import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import { CLAUDE_PROVIDER_ID } from "../../src/shared/providers";
import { scratchDir } from "../helpers/scratchDirs";
import { seedAccountRegistry, seedAccountRoot, seedAccountStore } from "./accountFixtures";
import { cardBody } from "./frames";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { promptInput } from "./prompt";
import { settingRow } from "./settings";
import { showCard, shownEntry, stageAtRest } from "./stack";
import { focusOn, pressKey, pressWindowKey, typeInto } from "./windowKeys";

/**
 * Personal details hidden on screen (docs/private-details.md). The captain's ask: "i want every PII to be hidden behind
 * a tooltip or something, not displayed directly on the surface. this is so that if people share or record or live
 * stream their screen, they don't have to worry about privacy", counting "only information that when exposed can be
 * used to affect the user. like email, ip address, keys etc. user’s first name, local machine names, user name etc
 * are fine".
 */

const TITLE = "Send the invoice to the studio";
const EMAIL = "sam.rivera@example.com";
const OTHER_EMAIL = "sam@studio.example";
const KEY = "sk-ant-api03-Zq8rT2vW9xYb4NcLm7Pd";
const BODY =
  `<p>Sam Rivera asked for the invoice at <b>${EMAIL}</b>.</p>` +
  "<p>The studio server answers at 192.168.1.20 and fd7a:115c:a1e0::1 on Sam’s MacBook Pro.</p>" +
  `<p>The draft sits in ~/Projects/studio-site, signed with ${KEY}.</p>`;
/** Every counted detail the seeded window draws somewhere. */
const COUNTED = [EMAIL, OTHER_EMAIL, "192.168.1.20", "fd7a:115c:a1e0::1", KEY, "10.0.0.12"];
/** Words the captain said are fine to show. */
const FINE = ["Sam’s MacBook Pro", "~/Projects/studio-site", "Sam Rivera"];

const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
const picture = (name: string) => (evidence ? join(evidence, name) : test.info().outputPath(name));

type Bars = { found: number; open: string[]; barred: string[] };

/**
 * Each counted detail the page draws, and whether a bar of the `inf-private` highlight covers it; the words the bars
 * cover. The details are looked for by their own words, never by the app's finder.
 */
const readBars = (body: HTMLElement, counted: readonly string[]): Bars => {
  const bars = [...(CSS.highlights.get("inf-private") ?? [])].filter(
    (range) => range instanceof Range && range.startContainer.isConnected,
  ) as Range[];
  const covered = (node: Text, start: number, end: number) =>
    bars.some(
      (range) =>
        range.startContainer === node &&
        range.endContainer === node &&
        range.startOffset <= start &&
        range.endOffset >= end,
    );
  const walk = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let found = 0;
  const open: string[] = [];
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    if (node.parentElement?.closest("script,style,textarea,input,select")) continue;
    for (const words of counted)
      for (let at = node.data.indexOf(words); at >= 0; at = node.data.indexOf(words, at + 1)) {
        found += 1;
        if (!covered(node, at, at + words.length)) open.push(words);
      }
  }
  return { found, open, barred: bars.map((range) => range.toString()) };
};

const windowBars = (page: Page) => page.locator("body").evaluate(readBars, COUNTED);
const pageBars = (page: Page) => cardBody(page, TITLE).locator("body").evaluate(readBars, COUNTED);

/** The middle of `words`' first drawing inside `holder`, in the window's coordinates. */
async function middleOf(holder: Locator, words: string): Promise<{ x: number; y: number }> {
  const box = await holder.evaluate((element, wanted) => {
    const walk = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
      const at = node.data.indexOf(wanted);
      if (at < 0) continue;
      const range = element.ownerDocument.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const [first] = range.getClientRects();
      if (first) return { x: first.left + first.width / 2, y: first.top + first.height / 2 };
    }
    return null;
  }, words);
  if (!box) throw new Error(`${words} is not drawn`);
  return box;
}

function seed(): string {
  const userDataDir = scratchDir("infinitary-private-details-");
  seedAccountRoot(userDataDir);
  const logins = [
    { id: "acct_claude_studio", email: OTHER_EMAIL },
    { id: "acct_claude_home", email: EMAIL },
  ];
  for (const { id } of logins) seedAccountStore(userDataDir, CLAUDE_PROVIDER_ID, id);
  seedAccountRegistry(
    userDataDir,
    logins.map(({ id, email }, index) => ({
      id,
      providerId: CLAUDE_PROVIDER_ID,
      kind: "subscription_oauth",
      label: email,
      enabled: true,
      createdAt: index + 1,
    })),
  );
  const db = openDatabase(userDataDir);
  try {
    const store = new CardStore(db);
    store.upsert({
      id: "card-private",
      author: "firstmate",
      meta: "first mate",
      priority: 30,
      title: TITLE,
      body: BODY,
      status: "ready",
      createdAt: Date.now(),
      actions: [{ id: "go", label: "Send it", variant: "primary", default: true }],
    });
    store.appendMessage({
      cardId: "card-private",
      who: "captain",
      text: `Use ${EMAIL}, and the printer at 10.0.0.12.`,
    });
  } finally {
    db.close();
  }
  return userDataDir;
}

test("emails, network addresses and keys are hidden on screen until shown", async () => {
  const { app, page, close } = await launchApp({ userDataDir: seed(), withMockProvider: true });
  try {
    await resizeWindow(app, page, { width: 1280, height: 800 });
    await showCard(page, TITLE);
    await stageAtRest(page);
    const entry = shownEntry(page);
    const thread = entry.getByText("and the printer at", { exact: false });

    // Every counted detail on the window and in the card's page sits under a bar; names, computers and paths do not.
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);
    const shown = await windowBars(page);
    const inPage = await pageBars(page);
    expect(shown.found).toBeGreaterThanOrEqual(2);
    expect(inPage.found).toBe(4);
    for (const words of FINE)
      expect([...shown.barred, ...inPage.barred].some((barred) => barred.includes(words))).toBe(
        false,
      );

    // Copying and the markup keep the real words.
    expect(
      await thread.evaluate((element) => {
        const selection = element.ownerDocument.getSelection();
        selection?.selectAllChildren(element);
        const copied = selection?.toString() ?? "";
        selection?.removeAllRanges();
        return copied;
      }),
    ).toContain(EMAIL);

    // A field holding a detail draws dots until it has the focus.
    await focusOn(promptInput(page));
    await typeInto(promptInput(page), `Write to ${EMAIL}`);
    await expect(promptInput(page)).not.toHaveAttribute("data-inf-private-field");
    await entry.locator("[data-card-title]").click();
    await expect(promptInput(page)).toHaveAttribute("data-inf-private-field", "");
    await regionShot(promptInput(page), picture("after-field.png"));
    await regionShot(entry.locator("[data-card-surface]"), picture("after-card.png"));
    if (evidence)
      await heroShot(app, page, {
        region: entry.locator("[data-card-surface]"),
        name: "private-details-on-screen",
      });

    // Pointing at a bar says what it hides; a click shows it, and Esc hides it again.
    const email = await middleOf(thread, EMAIL);
    await page.mouse.move(email.x, email.y);
    await expect(page.locator("[data-icon-label]")).toHaveText(m.privateDetailsPointEmail());
    await regionShot(entry.locator("[data-card-surface]"), picture("after-pointing.png"));
    await page.mouse.click(email.x, email.y);
    await expect.poll(async () => (await windowBars(page)).open).toContain(EMAIL);
    expect((await windowBars(page)).open).not.toContain("10.0.0.12");
    await page.keyboard.press("Escape");
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);

    // The card's page shows its own bar on a click.
    // An in-frame press at the bar's middle: a native click into a frame can be lost in the hidden test window.
    await cardBody(page, TITLE)
      .locator("b")
      .evaluate((bold) => {
        const box = bold.getBoundingClientRect();
        bold.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: box.left + box.width / 2,
            clientY: box.top + box.height / 2,
          }),
        );
      });
    await expect.poll(async () => (await pageBars(page)).open).toEqual([EMAIL]);
    await cardBody(page, TITLE).locator("body").press("Escape");
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);

    // A page's words that arrive later are hidden before the frame that draws them.
    const arrival = await cardBody(page, TITLE)
      .locator("body")
      .evaluate(async (body, counted) => {
        const started = performance.now();
        const added: HTMLElement[] = [];
        for (let index = 0; index < 200; index++) {
          const line = document.createElement("p");
          line.textContent = `Line ${index}: write to ${counted[0]} at ${counted[2]}.`;
          body.append(line);
          added.push(line);
        }
        await new Promise((drawn) => requestAnimationFrame(drawn));
        const tookMs = performance.now() - started;
        const bars = [...(CSS.highlights.get("inf-private") ?? [])].length;
        for (const line of added) line.remove();
        return { tookMs, bars };
      }, COUNTED);
    expect(arrival.bars).toBeGreaterThanOrEqual(400);
    writeFileSync(picture("arrival-time.json"), JSON.stringify(arrival, null, 2));

    // The key shows every detail and hides them again.
    await pressWindowKey(app, "s", ["meta", "alt"]);
    await expect.poll(async () => (await windowBars(page)).barred).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).barred).toEqual([]);
    await regionShot(entry.locator("[data-card-surface]"), picture("after-shown.png"));
    await pressWindowKey(app, "s", ["meta", "alt"]);
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    await expect.poll(async () => (await pageBars(page)).open).toEqual([]);

    // Settings → General holds the switch, off from the start.
    await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
    const row = settingRow(page, "private-details");
    await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    await regionShot(row, picture("after-general.png"));
    await pressKey(row.getByRole("switch"), " ");
    await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    await pressKey(row.getByRole("switch"), " ");
    await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "false");

    // Two accounts named by their emails read as Email 1 and Email 2, and say the real words to a screen reader.
    await pressKey(page.getByRole("tab", { name: "Intelligence", exact: true }), "Enter");
    const list = page.locator("[data-subscriptions-list]");
    await expect(list.locator("[data-account-row]")).toHaveCount(2);
    const names = list.locator("[data-account-name] [data-inf-private-stand-in] > [aria-hidden]");
    await expect(names).toHaveText([
      m.privateDetailsStandInEmail({ number: "1" }),
      m.privateDetailsStandInEmail({ number: "2" }),
    ]);
    await expect(list.locator("[data-account-name] [data-inf-private-real]")).toHaveText([
      OTHER_EMAIL,
      EMAIL,
    ]);
    await expect.poll(async () => (await windowBars(page)).open).toEqual([]);
    await regionShot(list, picture("after-accounts.png"));
  } finally {
    await close();
  }
});
