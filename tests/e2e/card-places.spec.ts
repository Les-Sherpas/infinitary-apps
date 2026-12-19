import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { cardPlaceWords } from "@shared/cardPlace";
import { INBOX_WORDS } from "@shared/integrations";
import { decode } from "@toon-format/toon";
import { INFINITARY_COMMAND } from "../../src/core/integrations";
import { runCardIdOf } from "../../src/core/orchestrator/runCards";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { leaveSettings } from "./handoverCards";
import { type LaunchedApp, launchApp } from "./launch";
import { settingsSection } from "./settings";
import { cardLeave, showCard, shownCard } from "./stack";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

/**
 * The captain's ask: "We need to be very clear about which cards are
 * actually visible by the user versus like it's put aside, waiting." On the
 * night it came up, the captain put aside an automation's card whose one row
 * was another task's question, and the row read as if it stood on their
 * stack. Here the captain's command reads that row with the run card put
 * aside and again once it is back.
 * - Data: one automation run's crew task with one question, which the rule's
 *   card draws as its row, seeded before launch.
 * - Completion signal: `card list` and `card show` through the linked
 *   command, against the running app, name the row's place each time.
 * - Platform prerequisites: `/bin/sh`, which the command's line runs in.
 * - Shared resources: none; the command's link goes into a scratch folder
 *   through `INFINITARY_INBOX_LINK_DIR`.
 */

const RULE = "r-weekly-reach";
const RUN_CARD = runCardIdOf(RULE);
const ROW = "card-export-send";
/** The row's place words while its automation card is in `holderPlace`. */
const rowWords = (holderPlace: "aside" | "on_stack") =>
  cardPlaceWords(
    { place: "inside", holder: RUN_CARD, holderPlace: { place: holderPlace } },
    String,
  );

function fixture(): string {
  const userDataDir = scratchDir("infinitary-card-places-");
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const worktreeDir = join(userDataDir, "worktrees", "export");
  mkdirSync(worktreeDir, { recursive: true });
  seedTask(tasks, {
    id: "export",
    title: "Send the weekly reach export",
    status: "idle",
    worktreeDir,
    shape: { kind: "implement", internal_step: true },
  });
  tasks.capture.saveOrigin(
    "export",
    { kind: "automation", ruleId: RULE, name: "Weekly reach export", run: 7 },
    true,
  );
  new CardStore(db).upsert({
    id: ROW,
    taskId: "export",
    author: "crewmate",
    title: "Send this week's reach export?",
    meta: "crewmate",
    body: "<p>The export is drafted for 14 subscribers.</p>",
    priority: 30,
    actions: [
      { id: "send", label: "Send it", default: true },
      { id: "hold", label: "Hold it" },
    ],
    status: "ready",
    createdAt: Date.now(),
  });
  db.close();
  return userDataDir;
}

/** A line run by `sh` as a person's own script runs it. */
function sh(line: string): Promise<string> {
  return new Promise((done) => {
    execFile(
      "/bin/sh",
      ["-c", line],
      { env: { PATH: process.env.PATH, HOME: process.env.HOME } },
      (_error, stdout) => done(stdout),
    );
  });
}

let launched: LaunchedApp | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

test("the command says a row of an automation card put aside is inside it, aside, and on the stack once it is back", async () => {
  const linkDir = scratchDir("infinitary-card-places-link-");
  launched = await launchApp({
    userDataDir: fixture(),
    withMockProvider: true,
    env: { INFINITARY_INBOX_LINK_DIR: linkDir },
  });
  const { app, page } = launched;

  // The command answers once the captain turns it on and links it (docs/integrations.md).
  await runFromSearch(app, page, "settings.integrations");
  const tab = settingsSection(page, "integrations");
  const section = tab.locator("[data-inbox-section]");
  const toggle = section.getByRole("switch", { name: INBOX_WORDS.toggle });
  await focusOn(toggle);
  await pressKey(toggle, "Space");
  const door = tab.locator("[data-inbox-door]");
  const link = door.getByRole("button", { name: INBOX_WORDS.link });
  await focusOn(link);
  await pressKey(link, "Enter");
  await expect(door.locator('[data-inbox-link="linked"]')).toContainText(
    INBOX_WORDS.linked(join(linkDir, INFINITARY_COMMAND)),
  );
  const line = (await door.locator("[data-inbox-line]").textContent()) ?? "";
  await leaveSettings(page);

  const read = async (words: string) =>
    decode((await sh(`${line} ${words}`)).split("\nhelp")[0] ?? "") as Record<string, unknown>;
  const listed = async () =>
    ((await read("card list --limit 50")).cards as { id: string; place: string }[] | undefined) ??
    [];

  const runCard = (await page.evaluate(() => window.infinitary.cards.list())).find(
    (card) => card.id === RUN_CARD,
  );
  if (!runCard) throw new Error("the automation drew no card for its run");
  await showCard(page, runCard.title);
  await cardLeave(page).click();
  await expect(shownCard(page, runCard.title)).toBeHidden();

  await expect
    .poll(async () => (await listed()).map((row) => [row.id, row.place]))
    .toEqual([
      [RUN_CARD, "aside"],
      [ROW, `inside ${RUN_CARD} (aside)`],
    ]);
  expect(((await read("card list --place on_stack")).cards as unknown[] | undefined) ?? []).toEqual(
    [],
  );
  const asideRow = await read(`card show ${ROW}`);
  expect(asideRow.place).toBe(rowWords("aside"));
  // The row is answered on its automation card, so a press naming the row points there.
  expect(await sh(`${line} card act ${ROW} send`)).toContain(`card show ${RUN_CARD}`);

  await page.evaluate((id) => window.infinitary.cards.minimize(id, false), RUN_CARD);
  await showCard(page, runCard.title);
  await expect
    .poll(async () => (await listed()).map((row) => [row.id, row.place]))
    .toEqual([
      [RUN_CARD, "on_stack"],
      [ROW, `inside ${RUN_CARD} (on_stack)`],
    ]);
  const backRow = await read(`card show ${ROW}`);
  expect(backRow.place).toBe(rowWords("on_stack"));
});
