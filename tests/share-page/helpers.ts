import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { base64url, newShareKey, seal, sealJson, shareKeys } from "../../src/shared/share/sealing";
import type { SharedCard } from "../../src/shared/share/sharedCard";
import { SHARE_TEST } from "./server";
import { SHARE_TEST_DIR } from "./setup";

/** The saved cards' envelopes, as the setup made them, in `cards/cards.json`'s order. */
export function envelopes(): SharedCard[] {
  return JSON.parse(readFileSync(join(SHARE_TEST_DIR, "envelopes.json"), "utf8")) as SharedCard[];
}

export type Shared = { id: string; key: string; owner: string; url: string };

/** An app's install fingerprint: 32 random bytes, so each test's links count apart. */
const fingerprint = base64url(newShareKey());

/** Shares a card as the app does: sealed with a new link key, sent to the service, opened at `/c/<id>#<key>`. */
export async function share(card: SharedCard): Promise<Shared> {
  const linkKey = newShareKey();
  const keys = await shareKeys(linkKey);
  const sealed = await seal(keys.card, new TextEncoder().encode(JSON.stringify(card)));
  const answer = await fetch(`${SHARE_TEST.page}/v1/links`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "Share-Fingerprint": fingerprint },
    body: sealed,
  });
  expect(answer.status, await answer.clone().text()).toBe(201);
  const made = (await answer.json()) as { id: string; owner: string };
  const key = base64url(linkKey);
  return { id: made.id, key, owner: made.owner, url: `${SHARE_TEST.page}/c/${made.id}#${key}` };
}

/** The author's Update link: the same link key seals the card's new version. */
export async function update(shared: Shared, card: SharedCard): Promise<void> {
  const keys = await shareKeys(Buffer.from(shared.key, "base64url"));
  const sealed = await seal(keys.card, new TextEncoder().encode(JSON.stringify(card)));
  const answer = await fetch(`${SHARE_TEST.page}/v1/links/${shared.id}/card`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
      Authorization: `Bearer ${shared.owner}`,
    },
    body: sealed,
  });
  expect(answer.status).toBe(200);
}

/** The author decided; `said`, when given, is shown to everyone, sealed. */
export async function decide(shared: Shared, said?: string): Promise<void> {
  const keys = await shareKeys(Buffer.from(shared.key, "base64url"));
  const decision = said ? await sealJson(keys.decision, { said }) : undefined;
  const answer = await fetch(`${SHARE_TEST.page}/v1/links/${shared.id}/decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${shared.owner}` },
    body: JSON.stringify(decision ? { decision } : {}),
  });
  expect(answer.status).toBe(200);
}

/** The author ended the link. */
export async function end(shared: Shared): Promise<void> {
  const answer = await fetch(`${SHARE_TEST.page}/v1/links/${shared.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${shared.owner}` },
  });
  expect(answer.status).toBe(204);
}

/** Pauses the link as three reports from three networks would (the stand-in only). */
export async function pause(shared: Shared): Promise<void> {
  expect(
    (await fetch(`${SHARE_TEST.page}/stand-in/pause/${shared.id}`, { method: "POST" })).status,
  ).toBe(204);
}

/** Opens a link and waits for its card to draw in its frame. */
export async function open(page: Page, url: string): Promise<FrameLocator> {
  await page.goto(url);
  await expect(page.locator(".card-body iframe")).toBeVisible();
  await expect(page.locator(".card-body")).not.toHaveAttribute("aria-busy", "true");
  return page.frameLocator(".card-body iframe");
}

/** What reached the collector since the last call, which also clears it. */
export async function collected(): Promise<{ kind: string; what: string }[]> {
  const answer = await fetch(`${SHARE_TEST.page}/stand-in/hits`, { method: "DELETE" });
  return (await answer.json()) as { kind: string; what: string }[];
}

/** Whether the page runs at a phone's width, where the notes are a sheet. */
export function phone(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) < 760;
}

/** Opens the notes: beside the card on a desktop, a sheet from its tab on a phone. */
export async function notes(page: Page): Promise<Locator> {
  if (phone(page)) await page.locator(".tab").click();
  const rail = page.locator(".rail");
  await expect(rail).toBeVisible();
  return rail;
}

/**
 * What a person presses to pick an option: its mark when the question is drawn as a tradeoff chart, which hides the
 * option rows, and otherwise its row.
 */
export async function option(frame: FrameLocator, name: string, value: string): Promise<Locator> {
  const control = `input[name="${name}"][value="${value}"]`;
  const mark = frame.locator(`fieldset:has(${control}) [data-inf-tradeoff-pick="${value}"]`);
  return (await mark.count()) ? mark : frame.locator("label", { has: frame.locator(control) });
}
