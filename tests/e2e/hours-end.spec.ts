import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { KnowledgeStore } from "../../src/core/storage/knowledgeStore";
import { HERE } from "../../src/shared/deviceNames";
import * as m from "../../src/shared/i18n/messages.generated";
import { AUTOMATIC_COMPUTER } from "../../src/shared/placement";
import type { TaskDetail } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import { crewComposer, crewmateView, sentBy } from "./crewmateTab";
import { seedRepo } from "./githubStub";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./mockModels";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { heroShot, regionShot } from "./pictures";
import { holdCpuBusy, homeReading, replayedCpu } from "./placementCpu";
import { replayedMemory, replayMemoryWithRoom } from "./placementMemory";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import {
  activityFrame,
  openRecord,
  recordCard,
  recordFrame,
  recordTab,
  showRecordTab,
  taskKey,
} from "./rails";
import { HOURS_END_MARKER, hoursEnd } from "./scenarios/hoursEnd";
import { showTabByKeys } from "./taskBrowser";
import { focusOn, typeInto } from "./windowKeys";

/**
 * Work leaves a computer when the hours in a direction end (INF-14681,
 * piece 3 of INF-14670's plan; docs/helper.md, "When the hours in a
 * direction end"): a task Automatic started on the only computer, in the
 * hours a direction gives it, is asked about again once it runs there;
 * when the answer keeps it off that computer and no other may take it, it
 * pauses at its turn's end, Activity quotes the direction, and a message
 * the person sends it then waits, as the line says.
 *
 * Real: the direction as the app stores it, both questions as the app sends
 * them through the person's own model, the start, the turn, the pause, the
 * Activity line and the message typed in the Crewmate tab. Stand-ins: the
 * model (`scenarios/hoursEnd.ts`), whose scripted answers prove the host's
 * side only, and this computer's processor and memory readings, recorded
 * ones with room (`placementCpu.ts`, `placementMemory.ts`).
 */

const PROJECT = "ledger";
const PROJECT_ID = "repo-ledger";
const DIRECTION = "Run ledger work on this computer only between 2 and 8 AM.";
// Quotes drop the direction's closing period.
const QUOTED = "Run ledger work on this computer only between 2 and 8 AM";
const TITLE = `ledger footer ${HOURS_END_MARKER}`;
const LATER = "Check the footer totals too.";

let launched: LaunchedApp;

test.beforeEach(async () => {
  const userDataDir = scratchDir("infinitary-hours-end-");
  const { repoDir } = seedRepo(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: PROJECT_ID,
    path: repoDir,
    name: PROJECT,
    setupKind: "clone",
    origin: `https://github.com/o/${PROJECT}.git`,
    delivery: "direct-pr",
    rigor: "quick",
    runsOn: AUTOMATIC_COMPUTER,
  });
  seedHostedOrigins(db, userDataDir);
  db.close();
  const now = Date.now();
  const knowledge = KnowledgeStore.open(join(userDataDir, "knowledge"));
  knowledge.saveDirection(
    {
      id: "d:ledger-hours",
      scope: PROJECT_ID,
      text: DIRECTION,
      origin: "captain-turn",
      revision: 1,
      retired: false,
      createdAt: now,
      updatedAt: now,
    },
    "publish",
    "The captain's words.",
  );
  knowledge.close();
  launched = await launchApp({ withMockProvider: true, scenarios: [hoursEnd], userDataDir });
  // The person's own model answers decisions, as the chat-model adapter.
  await launched.page.evaluate(
    (offering) =>
      window.infinitary.models.setDecisions({
        version: 1,
        answerer: { kind: "adapted", offering },
        egress: {},
      }),
    `${MOCK_PROVIDER_ID}/${MOCK_MODEL_ID}`,
  );
  // The runner is not the computer this journey describes: on a hosted Mac's
  // three processors and 7 GB, its own load can leave no room for a standard
  // task, and Automatic then rightly waits for room and never reaches the
  // hours. So the home reads INF-1129's recorded available counters and a
  // recorded memory reading with room before the task is asked for.
  await (await holdCpuBusy(launched))();
  await replayMemoryWithRoom(launched);
  await expect
    .poll(() => homeReading(launched), { timeout: 90_000 })
    .toMatchObject({
      status: "fresh",
      observation: { cpu: replayedCpu("available"), memory: replayedMemory() },
    });
});

test.afterEach(async () => {
  await launched.close();
});

test("a task whose hours end on the only computer pauses at its turn's end, Activity quotes the direction, and a message to it waits", async () => {
  test.setTimeout(240_000);
  const { page } = launched;
  await resizeWindow(launched.app, page, { width: 1280, height: 860 });
  const input = promptInput(page);
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.fill(`${SPAWN_PROMPT_MARKER} ${TITLE}`);
  await input.press("Enter");
  const key = await taskKey(page, TITLE);
  const id = (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
    (task) => task.key === key,
  )?.id as string;
  const detail = () =>
    page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id) as Promise<TaskDetail>;

  const line = m.placeHoursPaused({ computer: HERE.this, direction: QUOTED });
  await expect
    .poll(async () => (await detail()).events.map((event) => event.text), { timeout: 150_000 })
    .toContainEqual(line);
  const paused = await detail();
  // It started, ran its turn on this computer and stays there, paused.
  expect(paused).toMatchObject({ status: "active" });
  expect(paused.startedAt).not.toBeNull();
  expect(paused.events.filter((event) => event.text === line)).toHaveLength(1);

  const row = activityFrame(page).getByText(line);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await openRecord(page, key, id);
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  if (evidence) {
    // The record's Activity shows the line whole; the dock cuts it short.
    await showRecordTab(page, "activity");
    const entry = recordFrame(page).locator("[data-timeline-entry]", { hasText: line }).first();
    await expect(entry).toBeVisible();
    await resizeWindow(launched.app, page, { width: 1280, height: 1100 });
    const inView = () => entry.scrollIntoViewIfNeeded();
    await inView();
    await regionShot(recordCard(page), join(evidence, "hours-end-record.png"));
    await heroShot(launched.app, page, {
      region: entry,
      anchors: [
        recordCard(page).locator("[data-record-chrome]"),
        recordCard(page).locator("[data-record-title]"),
        recordTab(page, "activity"),
      ],
      name: "work-leaves-when-hours-end",
      ready: inView,
    });
  }

  // "Messages to it wait": a line typed to it now is kept, not delivered.
  await showTabByKeys(page, "crewmate");
  const field = crewComposer(crewmateView(page, id));
  await focusOn(field);
  await typeInto(field, LATER);
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  // The crewmate is idle, so a line not held would start its turn and lose
  // its queued mark; held, it keeps it.
  const sent = sentBy(crewmateView(page, id), "captain").filter({ hasText: LATER });
  await expect(sent).toHaveAttribute("data-crew-queued", "");
  expect(
    (await detail()).events.filter((event) => event.text === line),
    "still paused once the message is kept",
  ).toHaveLength(1);
});
