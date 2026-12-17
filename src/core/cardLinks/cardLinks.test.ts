import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ShareChoices, ShareLook } from "@shared/cardLinks";
import { type Card, cardSchema } from "@shared/cards";
import { fromBase64url, shareKeys, unseal, unsealJson } from "@shared/share/sealing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ShareStandIn } from "../../../tests/share-page/standIn";
import { loadOrCreateHomeIdentity } from "../devices/identity";
import { type AppDatabase, openInMemoryDatabase } from "../storage/db";
import { CardLinkStore } from "./cardLinkStore";
import { CardLinks } from "./cardLinks";
import { ShareServiceClient } from "./shareService";

/**
 * Cards shared as links, on the first mate's side (INF-14427's plan, part 3), against the share service's stand-in
 * over real HTTP: what leaves holds no hidden word, path or key; Reset ends every open link and Purge the links of the
 * cards it removed; answering a card closes voting and tells the page what was chosen only when the switch is on.
 */

const PATH = "/Users/sam/Projects/print-shop/src/cart/checkout.ts";
const KEY = "sk-ant-api03-Qm9vN2xT8pX4rW1cZ6yH3kJ5vB0nF7gD9sA2eU4iO6tL8qR1wE3yT5uI7oP9aS-AAAA";
const CLIENT = "Northwind";

/** A crewmate's decision as a report would raise it: a file path, a key it pasted, a client's name. */
function card(id: string, title: string): Card {
  return cardSchema.parse({
    id,
    status: "ready",
    author: "crewmate",
    priority: 10,
    title,
    meta: "crewmate",
    body: `<p>The checkout for ${CLIENT} rounds tax twice. The cause is in <code class="inf-mono">${PATH}</code>, where the cart total is rounded before the tax is added.</p>
<p>I tested with the staging key <code class="inf-mono">${KEY}</code>, which the run printed.</p>
<p>Round once, at the end, or keep both and show the rounding line?</p>`,
    actions: [
      { id: "once", label: "Round once at the end" },
      { id: "both", label: "Keep both and show it" },
    ],
    createdAt: Date.parse("2026-12-10T18:00:00Z"),
    taskId: "9e2a781e",
  });
}

const CHOICES: ShareChoices = { show: [], hide: [CLIENT], leaveOut: [], days: 7, name: "Sam" };
const LOOK: ShareLook = { style: "body { margin: 0; color: var(--fg-1); }", language: "en" };

let server: Server;
let address: string;
let keys: string;
let db: AppDatabase;

beforeAll(async () => {
  const standIn = new ShareStandIn();
  server = createServer((request, response) => {
    if (!standIn.handle(request, response)) response.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
});

beforeEach(() => {
  keys = mkdtempSync(join(tmpdir(), "inf-card-links-"));
  db = openInMemoryDatabase();
});

afterEach(() => {
  db.close();
  rmSync(keys, { recursive: true, force: true });
});

type Decide = { link: string; body: string };

function links(cards: Map<string, Card>) {
  const decides: Decide[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const decide = /^\/v1\/links\/([^/]+)\/decide$/.exec(url.pathname);
    if (decide?.[1]) decides.push({ link: decide[1], body: String(init?.body ?? "") });
    return fetch(input, init);
  };
  const store = new CardLinkStore(db);
  const made = new CardLinks({
    store,
    client: new ShareServiceClient(address, fetcher),
    card: (id) => cards.get(id),
    consentOn: () => false,
    disabled: () => false,
    homeKey: () => loadOrCreateHomeIdentity(keys).key,
    computerNames: () => ["Studio Mac"],
    readFile: () => undefined,
    now: () => Date.now(),
    emit: () => {},
  });
  return { links: made, decides };
}

/** The card a link's page reads: fetched from the service and opened with the key after # in the link. */
async function served(url: string): Promise<{ status: number; card?: Record<string, unknown> }> {
  const link = new URL(url);
  const id = link.pathname.split("/").at(-1) ?? "";
  const answer = await fetch(`${address}/v1/links/${id}/card`);
  if (!answer.ok) return { status: answer.status };
  const key = fromBase64url(link.hash.slice(1));
  if (!key) throw new Error(`no key in ${url}`);
  const opened = await unseal(
    (await shareKeys(key)).card,
    new Uint8Array(await answer.arrayBuffer()),
  );
  if (!opened) throw new Error("the copy does not open with the link's key");
  return { status: answer.status, card: JSON.parse(new TextDecoder().decode(opened)) };
}

async function created(shared: CardLinks, cardId: string) {
  const result = await shared.create(cardId, CHOICES, LOOK);
  if (!result.ok) throw new Error(`Create link refused: ${result.refusal}`);
  return result.link;
}

describe("cards shared as links", () => {
  it("sends a copy that holds no hidden word, path or key, with the name the author typed", async () => {
    const cards = new Map([
      ["card-tax", card("card-tax", `Checkout for ${CLIENT} rounds tax twice`)],
    ]);
    const { links: shared } = links(cards);
    const preview = shared.preview("card-tax", CHOICES, LOOK);
    if (!preview.ok) throw new Error(`preview refused: ${preview.refusal}`);
    expect(preview.preview.details.map((detail) => detail.kind).sort()).toEqual(["key", "path"]);

    const link = await created(shared, "card-tax");
    expect(link.url).toMatch(/\/c\/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{43}$/);
    const { card: copy } = await served(link.url);
    const text = JSON.stringify(copy);
    expect(text).not.toContain(CLIENT);
    expect(text).not.toContain(PATH);
    expect(text).not.toContain("/Users/sam");
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("sk-ant-");
    expect(copy?.author).toBe("Sam");
    expect(text).toContain("rounds tax twice");
  });

  it("replaces the copy with the revised card on Update link, and only once the card changed", async () => {
    const cards = new Map([["card-tax", card("card-tax", "Checkout rounds tax twice")]]);
    const { links: shared } = links(cards);
    const link = await created(shared, "card-tax");
    expect(shared.view().links[0]?.changed).toBe(false);
    const revised = card("card-tax", "Checkout rounds tax twice");
    cards.set("card-tax", {
      ...revised,
      body: revised.body.replace("Round once, at the end", "Round once, after the tax"),
    });
    expect(shared.view().links[0]?.changed).toBe(true);

    const updated = await shared.update(link.id, CHOICES, LOOK);
    expect(updated.ok && updated.link.version).toBe(2);
    expect(shared.view().links[0]?.changed).toBe(false);
    const { card: copy } = await served(link.url);
    expect(JSON.stringify(copy)).toContain("Round once, after the tax");
  });

  it("ends every open link when Reset asks, so the service answers gone for each", async () => {
    const cards = new Map([
      ["card-tax", card("card-tax", "Checkout rounds tax twice")],
      ["card-ship", card("card-ship", "Shipping labels print twice")],
    ]);
    const { links: shared } = links(cards);
    const urls = [
      (await created(shared, "card-tax")).url,
      (await created(shared, "card-ship")).url,
    ];
    expect(shared.openCount()).toBe(2);
    expect(await shared.endAll()).toEqual({ ended: 2, failed: 0 });
    expect(shared.openCount()).toBe(0);
    for (const url of urls) expect((await served(url)).status).toBe(404);
  });

  it("ends only the links of cards Purge task data removed", async () => {
    const cards = new Map([
      ["card-tax", card("card-tax", "Checkout rounds tax twice")],
      ["card-ship", card("card-ship", "Shipping labels print twice")],
    ]);
    const { links: shared } = links(cards);
    const tax = (await created(shared, "card-tax")).url;
    const ship = (await created(shared, "card-ship")).url;
    cards.delete("card-tax");
    await shared.endWhereCardGone();
    expect((await served(tax)).status).toBe(404);
    expect((await served(ship)).status).toBe(200);
    expect(shared.view().links.map((link) => link.cardId)).toEqual(["card-ship"]);
  });

  it("tells the page only that the card was decided, and what was chosen only with the switch on", async () => {
    const cards = new Map([
      ["card-tax", card("card-tax", "Checkout rounds tax twice")],
      ["card-ship", card("card-ship", "Shipping labels print twice")],
    ]);
    const { links: shared, decides } = links(cards);
    const quiet = await created(shared, "card-tax");
    const shown = await created(shared, "card-ship");
    await shared.showDecision(shown.id, true);
    expect(decides).toEqual([]);

    await shared.answered("card-tax", "Round once at the end");
    await shared.answered("card-ship", "Keep both and show it");
    const told = new Map(decides.map((decide) => [decide.link, decide.body]));
    expect(told.get(quiet.id)).toBe("{}");
    const sealed = (JSON.parse(told.get(shown.id) ?? "{}") as { decision?: string }).decision;
    const key = fromBase64url(new URL(shown.url).hash.slice(1));
    if (!sealed || !key) throw new Error("no decision was sent with the switch on");
    expect(await unsealJson((await shareKeys(key)).decision, sealed)).toEqual({
      said: "Keep both and show it",
    });
    expect(shared.view().links.every((link) => link.decided)).toBe(true);
  });
});
