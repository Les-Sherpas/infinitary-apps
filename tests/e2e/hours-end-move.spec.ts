import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { joinHome } from "../../src/core/helper/join";
import { PRIVATE_SCOPE } from "../../src/core/knowledge/access";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";
import { KnowledgeStore } from "../../src/core/storage/knowledgeStore";
import { HERE } from "../../src/shared/deviceNames";
import * as m from "../../src/shared/i18n/messages.generated";
import { AUTOMATIC_COMPUTER } from "../../src/shared/placement";
import type { TaskView } from "../../src/shared/tasks";
import { scratchDir } from "../helpers/scratchDirs";
import type { ScriptedCall } from "../helpers/scriptedCalls";
import { seedAccountAuth, seedAccountRegistry, seedAccountStore } from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { type LaunchedApp, launchApp } from "./launch";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import {
  computerReading,
  holdCpuBusy,
  homeReading,
  replayedCpu,
  replayHelperCpuAvailable,
} from "./placementCpu";
import { promptInput } from "./prompt";
import { served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { HOURS_MOVE_MARKER, homeHoursCalls, hoursMove, NIGHT_BOX } from "./scenarios/hoursMove";
import { starterFor } from "./starters";
import { pressWindowKey, typeInto } from "./windowKeys";

/**
 * Work leaves a computer when the hours in a direction end, for another
 * computer the directions allow (INF-14681, piece 3 of INF-14670's plan,
 * and the captain's answer 3 there: "Move at its turn's end; pause if no
 * computer may take it"; docs/helper.md, "When the hours in a direction
 * end"). A task Automatic started here, in the hours a direction gives this
 * computer, moves to the Night box once its turn ends, Activity quotes the
 * direction when the move is asked and when it is done, and this computer
 * is asked about it at most once a quarter hour.
 *
 * Real: the direction as the app stores it, both questions as the app sends
 * them through the person's own model, the start, the turn, the move to a
 * computer that runs work (the helper as the work mode composes it, joined
 * as another macOS user on this Mac) and the Activity lines. Stand-in: the
 * model (`scenarios/hoursMove.ts`), whose scripted answers prove the host's
 * side only.
 */

const BUILDER = { name: "builder", uid: (process.getuid?.() ?? userInfo().uid) + 1000 };
const GROK = starterFor("xai", "medium");
const DIRECTION =
  "Run website work on this computer only between 2 and 8 AM, then on the Night box.";
// Quotes drop the direction's closing period.
const QUOTED = "Run website work on this computer only between 2 and 8 AM, then on the Night box";
const TITLE = `website footer ${HOURS_MOVE_MARKER}`;
const QUARTER_MS = 15 * 60_000;

const runs: HelperRun[] = [];
const apps: LaunchedApp[] = [];
const restores: (() => void)[] = [];
test.afterEach(async () => {
  await Promise.all(runs.splice(0).map((run) => run.stop()));
  for (const restore of restores.splice(0)) restore();
  await catalogRefreshesSettled();
  for (const app of apps.splice(0)) await app.close();
});

function projectWithOrigin(): string {
  const root = scratchDir("infinitary-e2e-hours-move-");
  const origin = join(root, "origin.git");
  const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd });
  git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  const website = join(root, "website");
  git(root, ["clone", "--quiet", origin, website]);
  writeFileSync(join(website, "README.md"), "# website\n");
  git(website, ["add", "-A"]);
  git(website, ["-c", "user.name=E2E", "-c", "user.email=e2e@localhost", "commit", "-qm", "start"]);
  git(website, ["push", "--quiet", "origin", "HEAD:main"]);
  return website;
}

/** A Grok key, the crew's one account, which both computers hold, so either may run the task. */
function seedGrokKey(dir: string): void {
  seedAccountStore(dir, "xai", "acct_crew");
  seedAccountAuth(dir, "xai", "acct_crew", { xai: { type: "api_key", key: "disposable-key" } });
  seedAccountRegistry(dir, [
    {
      id: "acct_crew",
      providerId: "xai",
      kind: "api_key",
      label: "Crew",
      enabled: true,
      createdAt: 1,
    },
  ]);
}

function grokModels(port: number): string {
  const config = JSON.parse(mockModelsJson(port));
  config.providers.xai = {
    ...config.providers[MOCK_PROVIDER_ID],
    models: [{ id: GROK, name: "Mock Grok", input: ["text", "image"] }],
  };
  return JSON.stringify(config);
}

async function homeAndNightBox() {
  process.env.PI_OFFLINE = "1";
  const userDataDir = scratchDir("infinitary-e2e-hours-move-home-");
  seedGrokKey(userDataDir);
  const quota = join(userDataDir, "quota");
  const generatedAt = new Date().toISOString();
  seedQuotaFixture(
    quota,
    { generatedAt, providers: [] },
    {
      generatedAt,
      models: [{ provider: "grok", id: GROK, label: "Mock Grok", effectivePercentRemaining: 80 }],
    },
  );
  const now = Date.now();
  const knowledge = KnowledgeStore.open(join(userDataDir, "knowledge"));
  knowledge.saveDirection(
    {
      id: "d:website-hours",
      scope: PRIVATE_SCOPE,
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

  const app = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [hoursMove],
    modelsJson: grokModels,
    env: { INFINITARY_QUOTA_FIXTURE_DIR: quota },
  });
  apps.push(app);
  const { page } = app;
  // The person's own model answers decisions, as the chat-model adapter.
  await page.evaluate(
    (offering) =>
      window.infinitary.models.setDecisions({
        version: 1,
        answerer: { kind: "adapted", offering },
        egress: {},
      }),
    `${MOCK_PROVIDER_ID}/${MOCK_MODEL_ID}`,
  );
  // Both users read this one physical computer, so Automatic reads
  // INF-1129's recorded available counters rather than the runner's load.
  await (await holdCpuBusy(app))();
  await expect
    .poll(() => homeReading(app), { timeout: 90_000 })
    .toMatchObject({ status: "fresh", observation: { cpu: replayedCpu("available") } });
  restores.push(replayHelperCpuAvailable());
  const invite = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const dataDir = scratchDir("infinitary-e2e-hours-move-computer-");
  const port = app.mockProvider?.port;
  if (!port) throw new Error("The stand-in provider did not start.");
  seedGrokKey(dataDir);
  mkdirSync(join(dataDir, "pi-base"), { recursive: true });
  writeFileSync(join(dataDir, "pi-base", "models.json"), grokModels(port));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name: NIGHT_BOX, user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    resourceMemory: async () => {
      const reading = await homeReading(app);
      return reading?.status === "fresh" ? reading.observation.memory : null;
    },
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  await expect
    .poll(() => computerReading(app, joined.grant.deviceId), { timeout: 90_000 })
    .toMatchObject({ status: "fresh", observation: { cpu: replayedCpu("available") } });
  return { app, page, deviceId: joined.grant.deviceId };
}

async function ask(app: LaunchedApp, words: string, calls: ScriptedCall[]): Promise<void> {
  if (!app.mockProvider) throw new Error("Asking Firstmate needs the mock provider");
  await waitForFirstmateIdle(app.page);
  const answer = app.mockProvider.scriptFirstmateTurn(
    served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
    calls,
  );
  const input = promptInput(app.page);
  await pressWindowKey(app.app, "l", ["meta"]);
  await expect(input).toBeFocused();
  await input.press("ControlOrMeta+A");
  await typeInto(input, words);
  await input.press("Enter");
  await expect
    .poll(answer.outcome, { timeout: 30_000 })
    .toMatchObject({ state: "closed", results: calls.map(() => expect.any(String)) });
}

const view = (page: Page, id: string): Promise<TaskView | undefined> =>
  page.evaluate(
    (taskId) =>
      window.infinitary.tasks
        .board()
        .then((board) => board.tasks.find((task) => task.id === taskId)),
    id,
  );

test("a task whose hours end here moves at its turn's end to the computer the directions allow, quoting the direction", async () => {
  test.setTimeout(360_000);
  const { app, page, deviceId } = await homeAndNightBox();
  const { repo } = await page.evaluate(
    async ([path, automatic]) => {
      const result = await window.infinitary.repos.setup({ kind: "adopt", path, name: "website" });
      await window.infinitary.devices.runsOn(result.repo.id, automatic);
      // Both computers read this one computer's memory: the smallest size fits either.
      await window.infinitary.repos.configure(result.repo.id, {
        placementRequirements: { profile: "conversation" },
      });
      return result;
    },
    [projectWithOrigin(), AUTOMATIC_COMPUTER] as const,
  );
  const words = `Fix the ${TITLE}.`;
  await ask(app, words, [
    {
      name: "spawn_crewmate",
      args: {
        title: TITLE,
        goal: words,
        user_words: words,
        repo_id: repo.id,
        shape: { kind: "fix", skipped_plan_because: "A one-line fix" },
      },
    },
  ]);
  const { tasks } = await page.evaluate(() => window.infinitary.tasks.board());
  const id = tasks.find((task) => task.title === TITLE)?.id;
  if (!id) throw new Error(`No task "${TITLE}" was started`);
  const texts = async () =>
    (await page.evaluate((taskId) => window.infinitary.tasks.detail(taskId), id)).events.map(
      (event) => event.text,
    );

  // It starts here, in this computer's hours.
  await expect
    .poll(async () => (await view(page, id))?.startedAt ?? null, { timeout: 90_000 })
    .not.toBeNull();
  // Activity names the Night box as the move path names a computer.
  const label = async () => {
    const entry = (await page.evaluate(() => window.infinitary.devices.list())).find(
      (each) => each.id === deviceId,
    );
    if (!entry) throw new Error("The Night box is not on the list.");
    return entry.name;
  };
  const to = await label();
  const asked = m.placeHoursMoveAsked({ from: HERE.this, to, direction: QUOTED });
  const moved = m.placeHoursMoved({ from: HERE.this, to, direction: QUOTED });
  await expect.poll(texts, { timeout: 180_000 }).toContainEqual(moved);
  const lines = await texts();
  expect(lines.filter((line) => line === asked)).toHaveLength(1);
  expect(lines.filter((line) => line === moved)).toHaveLength(1);
  expect(lines.indexOf(asked)).toBeLessThan(lines.indexOf(moved));
  expect(lines).not.toContain(m.placeHoursPaused({ computer: HERE.this, direction: QUOTED }));
  expect((await view(page, id))?.executionDeviceId).toBe(deviceId);

  // This computer was asked about its watched work at most once a quarter hour.
  expect(homeHoursCalls.length).toBeGreaterThan(0);
  const quarters = homeHoursCalls.map((at) => Math.floor(at / QUARTER_MS));
  expect(new Set(quarters).size).toBe(quarters.length);
});
