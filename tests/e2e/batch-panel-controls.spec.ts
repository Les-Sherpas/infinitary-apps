import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import batchesManifest from "../../resources/runbooks/batches/panel/manifest.json" with {
  type: "json",
};
import * as words from "../../resources/runbooks/batches/panel/messages.generated";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import * as m from "../../src/shared/i18n/messages.generated";
import { panelCommandId } from "../../src/shared/keyboard";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { BRANCH, batchesPanel, CHANGES, HEAD, PANEL, REPO, RUNNING } from "./batchPanelFixtures";
import { panelBody } from "./frames";
import { seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { launchApp, SHORT_TICK } from "./launch";
import { pressPointer } from "./layout";
import { panelHeaderButton, shownPanelCardBody } from "./panelCards";
import { heroShot, regionShot } from "./pictures";
import { seedHostedOrigins, seedProject } from "./projectSeed";
import { stageAtRest } from "./stack";
import { commandSearch, focusOn, pressKey, pressWindowKey, runFromSearch } from "./windowKeys";

/**
 * The Batches panel's running batch, its waiting line and the controls on them
 * (docs/forge.md, "The Batches panel").
 *
 * - Promised result: a batch waiting in its CI's queue reads as waiting there;
 *   Pause, Resume, Stop and Start now work by keys, and by a real press after
 *   command search closes back into a card; and each waiting change says whether
 *   it fits or which change or task it waits for.
 * - Data: a batched project with a 3-hour gap and real commits on each change's
 *   branch, with batch #31 checking and one change waiting, or with no batch open
 *   and every change waiting, paused.
 * - Completion signal: the panel's and the details card's rows as drawn, and the
 *   pull requests, branches and check runs the GitHub stand-in holds.
 * - Platform prerequisites: none beyond the hermetic launcher.
 * - Shared resources: none; its own userData, HOME and GitHub stand-in.
 */

/** A pull request stacked on another branch (`launchChecking`'s `stacked`). */
const STACKED_TITLE = "feat(parser): read the units beside each date";
/** The change of an open task with no approval yet, whose branch a pull request is stacked on. */
const DATES_TITLE = "feat(parser): read dates written with month names";
/** A check run a concurrency group holds, as a test repository's run read (docs/forge.md, "The check watch"). */
const QUEUED = (createdAt: number) => ({
  name: "unit-tests",
  status: "pending",
  conclusion: null,
  started_at: new Date(createdAt).toISOString(),
});

/**
 * A batched project with a 3-hour gap whose batch #31 of two changes runs its checks, and one
 * more change waiting in line; launched against a disposable GitHub serving the batch's pull
 * request with its checks still running. Each change is a real commit on its own branch, so the
 * app's own combine and push can form the next batch. `paused` instead has no batch open and all
 * three changes waiting with new batches paused, with Chromium's routed pointer for real presses.
 * With `part`, a fourth change waits too, built on another approved change whose task is still
 * open but out of line, as one sent back from its batch is while it is rebuilt. With `stacked`,
 * a fourth change waits ahead of the others: a pull request stacked on the parser change's branch
 * (`"parser"`), or on the branch of a dates task that is open and not approved yet, so no change in
 * line has that branch (`"dates"`).
 */
async function launchChecking({
  paused = false,
  part = false,
  stacked,
  queued = false,
}: {
  paused?: boolean;
  part?: boolean;
  stacked?: "parser" | "dates";
  /** The batch's unit tests have waited 40 minutes in its CI's queue and not started. */
  queued?: boolean;
} = {}) {
  const userDataDir = scratchDir("infinitary-batch-controls-");
  const { repoDir, branchHead } = seedRepo(userDataDir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" });
  const heads = {} as Record<"parser" | "export" | "legend", string>;
  for (const id of ["parser", "export", "legend"] as const) {
    git("checkout", "--quiet", "-b", `inf/${id}`, "main");
    writeFileSync(join(repoDir, `${id}.txt`), `${CHANGES[id]}\n`);
    git("add", `${id}.txt`);
    git("commit", "--quiet", "-m", CHANGES[id]);
    heads[id] = branchHead(`inf/${id}`);
    git("checkout", "--quiet", "main");
  }
  const github = await startGitHubStub();
  github.serveNumbered({ number: 31, branch: BRANCH, title: "Batch of 2 changes", headSha: HEAD });
  // #31's branch was pushed before this copy was made; every later branch is the app's own push.
  github.headOf((branch) => (branch === BRANCH ? HEAD : branchHead(branch)));
  // The batch's unit tests run as workflow run 7, which its pull request started on its branch.
  github.setChecks(
    queued
      ? // GitHub sets a check run's started_at when it is created, even while it waits.
        [QUEUED(Date.now() - 40 * 60_000)].map((check) => ({ ...check, run: 7, branch: BRANCH }))
      : RUNNING.map((check) => ({ ...check, run: 7, branch: BRANCH })),
  );
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO,
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  db.prepare("UPDATE repos SET batch_gap_minutes = 180 WHERE id = ?").run(REPO);
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const now = Date.now();
  const ids = ["parser", "export", "legend"] as const;
  const keys = {} as Record<(typeof ids)[number], string> & {
    base?: string;
    axis?: string;
    units?: string;
    dates?: string;
  };
  for (const id of ids) {
    keys[id] = seedTask(tasks, {
      id: `t-${id}`,
      title: CHANGES[id],
      repoId: REPO,
      repoDir,
      branch: `inf/${id}`,
      status: "idle",
      startPolicy: "on-request",
    }).key;
    // The captain's merge click kept each change's approval at its version.
    seedDelivery(tasks, `t-${id}`, {
      mergeAuthorization: {
        version: 1,
        id: `approval-${id}`,
        generation: 1,
        issuer: "captain",
        at: now - 3 * 60 * 60_000,
        card: { id: `card-${id}`, offerId: `offer-${id}`, actionId: "merge" },
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "o",
          name: "meterlab",
          branch: `inf/${id}`,
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: heads[id],
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
      },
    });
  }
  const change = (id: (typeof ids)[number]) => ({
    taskId: `t-${id}`,
    branch: `inf/${id}`,
    head: heads[id],
    title: CHANGES[id],
    body: "",
    at: now - 3 * 60 * 60_000,
  });
  const parts = [];
  const ahead = [];
  if (part) {
    git("checkout", "--quiet", "-b", "inf/axis", "main");
    writeFileSync(join(repoDir, "axis.txt"), `${CHANGES.axis}\n`);
    git("add", "axis.txt");
    git("commit", "--quiet", "-m", CHANGES.axis);
    git("checkout", "--quiet", "main");
    keys.base = seedTask(tasks, {
      id: "t-base",
      title: "feat(chart): draw the time axis",
      repoId: REPO,
      repoDir,
      branch: "inf/base",
      status: "idle",
      startPolicy: "on-request",
    }).key;
    keys.axis = seedTask(tasks, {
      id: "t-axis",
      title: CHANGES.axis,
      repoId: REPO,
      repoDir,
      branch: "inf/axis",
      status: "idle",
      startPolicy: "on-request",
    }).key;
    // Approved at this version, as the base's own approval stands while it is rebuilt.
    seedDelivery(tasks, "t-axis", {
      mergeAuthorization: {
        version: 1,
        id: "approval-axis",
        generation: 1,
        issuer: "captain",
        at: now - 2 * 60 * 60_000,
        card: { id: "card-axis", offerId: "offer-axis", actionId: "merge" },
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "o",
          name: "meterlab",
          branch: "inf/axis",
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: branchHead("inf/axis"),
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
      },
    });
    parts.push({
      taskId: "t-axis",
      branch: "inf/axis",
      head: branchHead("inf/axis"),
      title: CHANGES.axis,
      body: "",
      at: now - 2 * 60 * 60_000,
      after: "t-base",
      base: "inf/base",
    });
  }
  if (stacked === "dates") {
    git("checkout", "--quiet", "-b", "inf/dates", "main");
    writeFileSync(join(repoDir, "dates.txt"), `${DATES_TITLE}\n`);
    git("add", "dates.txt");
    git("commit", "--quiet", "-m", DATES_TITLE);
    git("checkout", "--quiet", "main");
    keys.dates = seedTask(tasks, {
      id: "t-dates",
      title: DATES_TITLE,
      repoId: REPO,
      repoDir,
      branch: "inf/dates",
      status: "idle",
      startPolicy: "on-request",
    }).key;
  }
  if (stacked) {
    // A pull request of its own whose base is that branch, built on its commit, and approved an
    // hour before the parser change, so it stands ahead of it in line.
    git("checkout", "--quiet", "-b", "inf/units", `inf/${stacked}`);
    writeFileSync(join(repoDir, "units.txt"), `${STACKED_TITLE}\n`);
    git("add", "units.txt");
    git("commit", "--quiet", "-m", STACKED_TITLE);
    git("checkout", "--quiet", "main");
    const head = branchHead("inf/units");
    const at = now - 4 * 60 * 60_000;
    keys.units = seedTask(tasks, {
      id: "t-units",
      title: STACKED_TITLE,
      repoId: REPO,
      repoDir,
      branch: "inf/units",
      status: "idle",
      startPolicy: "on-request",
    }).key;
    seedDelivery(tasks, "t-units", {
      mergeAuthorization: {
        version: 1,
        id: "approval-units",
        generation: 1,
        issuer: "captain",
        at,
        card: { id: "card-units", offerId: "offer-units", actionId: "merge" },
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "o",
          name: "meterlab",
          branch: "inf/units",
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: head,
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
      },
    });
    // The line keeps approval order, so the earlier approval stands first.
    ahead.push({
      taskId: "t-units",
      branch: "inf/units",
      head,
      title: STACKED_TITLE,
      body: "",
      at,
      base: `inf/${stacked}`,
    });
  }
  new RepoRegistry(db, userDataDir).recordBatch(
    REPO,
    paused
      ? {
          line: [...ahead, ...ids.map(change), ...parts],
          formed: now - 41 * 60_000,
          paused: { at: now - 105 * 60_000 },
          receipts: [],
          leftOut: [],
        }
      : {
          line: [change("legend")],
          open: {
            branch: BRANCH,
            base: "0000000000000000000000000000000000000000",
            head: HEAD,
            since: now - 41 * 60_000,
            number: 31,
            url: "https://github.com/o/meterlab/pull/31",
            members: [
              { ...change("parser"), commit: "a".repeat(40) },
              { ...change("export"), commit: HEAD },
            ],
          },
          formed: now - 41 * 60_000,
          receipts: [],
          leftOut: [],
        },
  );
  db.close();
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    gpuBenchmarking: paused,
    env: { ...github.env, ...SHORT_TICK },
  });
  return { launched, github, keys };
}

// The approved plan for a CI that takes few runs at once: the Batches panel says a batch whose run
// has not started waits in its CI's queue, with how long, never that its checks run.
test("a batch whose checks wait in its CI's queue reads as waiting there", async () => {
  test.setTimeout(3 * 60_000);
  const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
  const { launched, github } = await launchChecking({ queued: true });
  const { page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const count = body.locator('[data-batches-count="queued"]');
    // Read 40 minutes after the run was created, or 41 once the launch crossed a minute.
    await expect(count).toHaveText(
      new RegExp(
        // The count after the first follows its " · " separator.
        `^( · )?(${["40m", "41m"].map((duration) => words.batchesPanelCountQueuedFor({ duration })).join("|")})$`,
      ),
    );
    await expect(body.locator('[data-batches-count="running"]')).toHaveCount(0);
    if (evidence) await regionShot(panel, join(evidence, "batches-panel-queued-after.png"));
    await heroShot(launched.app, page, { region: panel, name: "ci-queue-waiting" });
    await runFromSearch(launched.app, page, panelCommandId(PANEL, "open"));
    const card = shownPanelCardBody(page, PANEL, "details");
    // Run 7 reads as two checks: the workflow run's own row and its one check run, both held.
    await expect(card.locator("[data-batches-details-queued]")).toHaveText(
      words.batchesPanelCountQueued({ count: "2" }),
    );
  } finally {
    await launched.close();
    await github.close();
  }
});

// The captain's ask for manual control of their batches - "stop current batch, start the waiting
// batch, hold the waiting batch (past the scheduled gap)" - on the Batches panel, and their answer
// on Stop: "Close it: changes go back in line, paused". The approved plan's done-when list: Pause
// holds the waiting batch, Resume lets it go, Stop closes the pull request, its changes wait
// paused, and the last day shows it stopped by the captain, and Start now forms the next batch at
// once. Its part 2: a running workflow on a disposable GitHub reads cancelled after Stop. Every
// feature works from the keyboard (docs/keyboard.md), so the panel is driven by keys.
test("the Batches panel pauses, resumes, stops and starts batches by keys", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github } = await launchChecking();
  const { page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const at = (stop: string) => body.locator(`[data-batches-stop="${stop}:${REPO}"]`);

    await test.step("Pause holds new batches in the captain's own words, and Resume lets them form", async () => {
      // A batch is open, so Start now waits for it to end; End reaches the waiting row's Pause.
      const first = at("open").locator("button").first();
      await focusOn(first);
      await pressKey(first, "End");
      await expect(at("pause")).toBeFocused();
      await expect(at("start-now")).toHaveCount(0);
      await pressKey(at("pause"), "Enter");
      await expect(body.locator("[data-batches-paused]")).toContainText(
        words
          .batchesPanelPausedLine({ time: "" })
          .replace(/\s*\.$/, "")
          .trim(),
      );
      // The keyboard stays on the control that took Pause's place.
      await expect(at("resume")).toBeFocused();
      await pressKey(at("resume"), "Enter");
      await expect(body.locator("[data-batches-paused]")).toHaveCount(0);
      await expect(at("pause")).toBeFocused();
    });

    await test.step("Stop asks first, and Keep it leaves the batch running", async () => {
      await pressKey(at("pause"), "Home");
      await pressKey(at("open").locator("button").first(), "ArrowDown");
      await expect(at("stop")).toBeFocused();
      await pressKey(at("stop"), "Enter");
      const confirm = body.locator("[data-batches-confirm]");
      await expect(confirm).toContainText(words.batchesPanelStopAsk({ number: "31" }));
      await expect(confirm).toContainText(words.batchesPanelStopSays({ count: 2 }));
      await expect(at("confirm")).toBeFocused();
      await pressKey(at("confirm"), "ArrowDown");
      await expect(at("keep")).toBeFocused();
      await pressKey(at("keep"), "Enter");
      await expect(confirm).toHaveCount(0);
      await expect(at("stop")).toBeFocused();
      expect(github.deletedBranches()).not.toContain(BRANCH);
      expect(github.cancelledCheckRuns()).toEqual([]);
    });

    await test.step("Stop batch closes the pull request and puts its changes back in line, paused", async () => {
      await pressKey(at("stop"), "Enter");
      await pressKey(at("confirm"), "Enter");
      // The app deletes the batch's branch only once GitHub reads its pull request closed.
      await expect.poll(() => github.deletedBranches(), { timeout: 30_000 }).toContain(BRANCH);
      // Its workflow run still running at the stopped version is cancelled.
      await expect.poll(() => github.cancelledCheckRuns(), { timeout: 30_000 }).toEqual([7]);
      await expect(body.locator("[data-batches-open]")).toHaveCount(0);
      await expect(body.locator("[data-batches-line]")).toContainText(
        words.batchesPanelWaiting({ count: 3 }),
      );
      await expect(body.locator("[data-batches-paused]")).toBeVisible();
      // The keyboard lands on the line its changes went back to.
      await expect(at("line").locator("button").first()).toBeFocused();
      await expect(at("resume")).toBeVisible();
      const lastDay = body.getByRole("button", { name: words.batchesPanelLastDay(), exact: false });
      await focusOn(lastDay);
      await pressKey(lastDay, "Enter");
      await expect(body.locator('[data-batches-finished="31"]')).toContainText(
        words.batchesPanelStopped(),
      );
      expect(github.pulls()).toEqual([]);
    });

    await test.step("Start now forms the next batch at once with the changes that went back", async () => {
      // The next batch's own checks start running at its new version.
      github.setChecks(RUNNING.map((check) => ({ ...check })));
      const line = at("line").locator("button").first();
      await focusOn(line);
      await pressKey(line, "ArrowDown");
      await expect(at("start-now")).toBeFocused();
      await pressKey(at("start-now"), "Enter");
      // The app combines and pushes the three changes and opens the batch's pull request, with
      // the three-hour gap since #31 formed under an hour gone.
      await expect.poll(() => github.pulls().length, { timeout: 30_000 }).toBe(1);
      await expect(body.locator("[data-batches-open]")).toBeVisible();
      await expect(body.locator("[data-batches-paused]")).toHaveCount(0);
      await expect(at("open").locator("button").first()).toBeFocused();
    });
  } finally {
    await launched.close();
    await github.close();
  }
});

// A Stop whose close GitHub takes but cannot read back still pauses new batches, as the captain's
// answer on Stop has it ("Close it: changes go back in line, paused"), and says so in the app's
// words. It keeps the keyboard in the panel (docs/keyboard.md): the pressed button was disabled
// while it ran, and a refused Stop's confirm is gone, so focus goes back to Stop.
test("a Stop the app cannot finish says why, pauses new batches and keeps the keyboard on Stop", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github } = await launchChecking();
  const { page } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const at = (stop: string) => body.locator(`[data-batches-stop="${stop}:${REPO}"]`);
    // GitHub cannot read #31 back, so the app cannot tell whether it closed.
    github.setPullReadFailure(31, { status: 502, message: "Server Error" });
    const first = at("open").locator("button").first();
    await focusOn(first);
    await pressKey(first, "ArrowDown");
    await expect(at("stop")).toBeFocused();
    await pressKey(at("stop"), "Enter");
    await pressKey(at("confirm"), "Enter");
    await expect(body.locator("[data-batches-refused]")).toHaveText(
      m.batchesControlStopUnread({ label: "#31" }),
      { timeout: 30_000 },
    );
    await expect(body.locator("[data-batches-confirm]")).toHaveCount(0);
    await expect(at("stop")).toBeFocused();
    await expect(body.locator("[data-batches-paused]")).toBeVisible();
    await expect(at("resume")).toBeVisible();
  } finally {
    await launched.close();
    await github.close();
  }
});

// The captain's ask "why there's "1 not checked yet" for a long time? why is that one not
// checked?" (INF-11415's answer): a part whose base was sent back from its batch is held out of
// practice until its base is back in line, and the panel counted it as not checked yet. It now
// says which change the part waits for, in the counts line and in the details card.
test("a waiting part whose base is out of line reads as waiting for that change", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github, keys } = await launchChecking({ paused: true, part: true });
  const { page } = launched;
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const base = keys.base ?? "";
    await expect(body.locator("[data-batches-line]")).toContainText(
      words.batchesPanelWaiting({ count: 4 }),
      { timeout: 30_000 },
    );
    await expect(body.locator("[data-batches-line-practice]")).toHaveText(
      [
        words.batchesPanelPracticeFits({ count: 3 }),
        words.batchesPanelPracticeWaitsFor({ count: 1, key: base }),
      ].join(" · "),
      { timeout: 30_000 },
    );
    if (evidence) {
      await regionShot(panel, join(evidence, "batches-panel-waits-for-after.png"));
      await heroShot(launched.app, page, { region: panel, name: "batches-waits-for-change" });
    }
    await panelHeaderButton(page, PANEL, "open").click();
    const details = shownPanelCardBody(page, PANEL, "details");
    await expect(
      details
        .locator('[data-batches-details-line] tr[data-batches-details-state="waits-for"]')
        .filter({ hasText: words.batchesPanelChangeWaitsFor({ key: base }) }),
    ).toHaveCount(1, { timeout: 30_000 });
    if (evidence)
      await regionShot(
        details.locator("[data-batches-details-line]"),
        join(evidence, "batches-details-waits-for-after.png"),
      );
  } finally {
    await launched.close();
    await github.close();
  }
});

// The captain's ask "what is this guy that's not checked?" (INF-15989's answer): a pull request
// stacked on another approved change's branch, approved before that change, stood ahead of it
// in line, so practice left it out untried and the panel counted it as not checked yet. It now
// goes right behind the change it is stacked on, practice reads it as fitting there, and its
// details say so by that change's key.
test("a stacked change approved before the change it is stacked on fits right behind it", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github, keys } = await launchChecking({ paused: true, stacked: "parser" });
  const { page } = launched;
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    await expect(body.locator("[data-batches-line]")).toContainText(
      words.batchesPanelWaiting({ count: 4 }),
      { timeout: 30_000 },
    );
    await expect(body.locator("[data-batches-line-practice]")).toHaveText(
      words.batchesPanelPracticeFits({ count: 4 }),
      { timeout: 30_000 },
    );
    if (evidence) {
      await regionShot(panel, join(evidence, "batches-panel-stacked-after.png"));
      await heroShot(launched.app, page, {
        region: panel,
        name: "stacked-change-checked-behind-its-base",
      });
    }
    await panelHeaderButton(page, PANEL, "open").click();
    const details = shownPanelCardBody(page, PANEL, "details");
    await expect(
      details
        .locator('[data-batches-details-line] tr[data-batches-details-state="fits"]')
        .filter({ hasText: keys.units ?? "" }),
    ).toContainText(words.batchesPanelJoinsBehind({ key: keys.parser }), { timeout: 30_000 });
    if (evidence)
      await regionShot(
        details.locator("[data-batches-details-line]"),
        join(evidence, "batches-details-stacked-after.png"),
      );
  } finally {
    await launched.close();
    await github.close();
  }
});

// The same ask's follow-up (INF-15998): a pull request stacked on the branch of a task that is not
// approved yet has no change in line or in a batch to go behind, so practice left it out untried
// and the panel counted it as not checked yet. It now reads as waiting for that task by its key,
// in the counts line and in the details card.
test("a stacked change whose base task is out of line reads as waiting for that task", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github, keys } = await launchChecking({ paused: true, stacked: "dates" });
  const { page } = launched;
  const evidence =
    test.info().repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const dates = keys.dates ?? "";
    await expect(body.locator("[data-batches-line]")).toContainText(
      words.batchesPanelWaiting({ count: 4 }),
      { timeout: 30_000 },
    );
    await expect(body.locator("[data-batches-line-practice]")).toHaveText(
      [
        words.batchesPanelPracticeFits({ count: 3 }),
        words.batchesPanelPracticeWaitsFor({ count: 1, key: dates }),
      ].join(" · "),
      { timeout: 30_000 },
    );
    if (evidence) {
      await regionShot(panel, join(evidence, "batches-panel-stacked-out-after.png"));
      await heroShot(launched.app, page, {
        region: panel,
        name: "stacked-change-waits-for-its-base-task",
      });
    }
    await panelHeaderButton(page, PANEL, "open").click();
    const details = shownPanelCardBody(page, PANEL, "details");
    const units = details
      .locator('[data-batches-details-line] tr[data-batches-details-state="waits-for"]')
      .filter({ hasText: keys.units ?? "" });
    await expect(units).toContainText(words.batchesPanelChangeWaitsFor({ key: dates }), {
      timeout: 30_000,
    });
    await expect(units).toContainText(words.batchesPanelJoinsChecked());
    if (evidence)
      await regionShot(
        details.locator("[data-batches-details-line]"),
        join(evidence, "batches-details-stacked-out-after.png"),
      );
  } finally {
    await launched.close();
    await github.close();
  }
});

// The captain pressed Start now in a paused Batches panel with their own mouse and was told "Only
// your own click or key press in this panel changes a setting" (INF-8674): after the app had put
// focus back into a card's frame itself, closing command search, the window's page went on naming
// that card while Chromium had moved focus into the panel. Start now and Resume share one path, so
// both are pressed from that state; a script's click there still changes nothing.
test("a mouse press on Resume or Start now counts after command search closes back into a card", async () => {
  test.setTimeout(3 * 60_000);
  const { launched, github } = await launchChecking({ paused: true });
  const { page, app } = launched;
  try {
    const panel = batchesPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${batchesManifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const at = (stop: string) => body.locator(`[data-batches-stop="${stop}:${REPO}"]`);
    const paused = body.locator("[data-batches-paused]");
    const refused = body.locator("[data-batches-refused]");
    await expect(paused).toBeVisible({ timeout: 30_000 });
    // The captain's ask to see how the waiting changes fit (INF-11002's answer): the waiting row
    // counts them, and once the app's first passes try all three in the next batch, all fit.
    await expect(body.locator("[data-batches-line-practice]")).toHaveText(
      words.batchesPanelPracticeFits({ count: 3 }),
      { timeout: 30_000 },
    );
    await panelHeaderButton(page, PANEL, "open").click();
    const details = shownPanelCardBody(page, PANEL, "details");
    // The waiting line's practice result arrives on its own, after the app's first passes, and
    // redraws the details card's waiting rows. Arriving between the pointer going down and
    // coming up, a redraw moved the press's target, so the press ended beside it and clicked
    // nothing. Every press waits for it.
    await expect(
      details
        .locator('[data-batches-details-line] tr[data-batches-details-state="fits"]')
        .filter({ hasText: words.batchesPanelChangeFits() }),
    ).toHaveCount(3, { timeout: 30_000 });
    // A heading in the details card: a press there focuses the card and runs nothing.
    const card = details.locator("[data-batches-details] h3").first();
    await expect(card).toBeVisible();
    const pageNamesCard = () =>
      page.evaluate(
        () =>
          document.activeElement instanceof HTMLIFrameElement &&
          document.activeElement.closest("[data-panel-card-page]") !== null,
      );
    // The captain's own press in the card, then command search opened and closed back into it.
    // The press is aimed once the host has given the card's frame the height its page draws and
    // the stage has centred the card at it, as the captain clicks a card that has come to rest:
    // after Resume the card's page drops its paused heading, the host shortens the card a few
    // frames later and the stage moves it down, so a press aimed in between lands on the card's
    // title row in the window's own page and focus never goes into the card's frame (INF-9563).
    // Command search opens only once the press has put focus in the card: the card's page handles
    // the press in its own process, and command search opened before it has gives focus back to
    // what held it before the press.
    const closeSearchIntoCard = async () => {
      await expect
        .poll(
          () =>
            details
              .locator("body")
              .evaluate((drawn) => innerHeight === Math.ceil(drawn.getBoundingClientRect().height)),
          { message: "the host has sized the details card to its page before the press" },
        )
        .toBe(true);
      await stageAtRest(page);
      await pressPointer(page, card);
      await expect
        .poll(pageNamesCard, { message: "the press has put focus in the card" })
        .toBe(true);
      await pressWindowKey(app, "k", ["meta"]);
      await expect(commandSearch(page).dialog).toBeVisible();
      await pressWindowKey(app, "Escape");
      await expect(commandSearch(page).dialog).toHaveCount(0);
      await expect.poll(pageNamesCard).toBe(true);
    };
    // A press in the panel is aimed once the host has given the panel's frame the height its page
    // draws: the page draws a change a moment before its frame takes the new height, and the rail
    // moves the panel with it.
    const pressInPanel = async (target: Locator) => {
      await expect
        .poll(
          () =>
            body
              .locator("body")
              .evaluate((drawn) => innerHeight === Math.ceil(drawn.getBoundingClientRect().height)),
          { message: "the host has sized the panel to its page before the press" },
        )
        .toBe(true);
      await pressPointer(page, target);
    };

    await test.step("a script's click in the panel while the card holds focus changes nothing", async () => {
      await closeSearchIntoCard();
      await at("resume").evaluate((button) => (button as HTMLButtonElement).click());
      await expect(refused).toHaveText(m.panelChangeNotAsked());
      await expect(paused).toBeVisible();
    });

    await test.step("the captain's own press on Resume lets new batches form", async () => {
      await closeSearchIntoCard();
      await pressInPanel(at("resume"));
      await expect(paused).toHaveCount(0);
      await expect(refused).toHaveCount(0);
      // The details card's page hears the batches apart from the panel's, and may drop its paused
      // heading after the panel has.
      await expect(details.locator("[data-batches-details-paused]")).toHaveCount(0);
    });

    await test.step("the captain's own press on Start now forms the next batch at once", async () => {
      await closeSearchIntoCard();
      await pressInPanel(at("start-now"));
      await expect.poll(() => github.pulls().length, { timeout: 30_000 }).toBe(1);
      await expect(refused).toHaveCount(0);
    });
  } finally {
    await launched.close();
    await github.close();
  }
});
