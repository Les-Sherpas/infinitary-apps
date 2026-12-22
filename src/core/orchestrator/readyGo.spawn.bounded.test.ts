/**
 * The rule behind the captain's "this is a batch repair which should have
 * auto-merged ... how would you fix it?" and INF-16583's answer, "Reuse the
 * queued first-start checkpoint for an immediate spawn missing a policy
 * decision", as a bounded check on a real CrewSupervisor through the crew
 * harness:
 *
 *   A project change the first mate spawns to start now, whose spawn left
 *   its merging to the project while the merge decision use is on and a
 *   direction heard from the captain is served to its crew, reaches
 *   placement only on the first mate's go given after the spawn - its
 *   start_now, or the start as is that stands in when it cannot answer, ends
 *   its turn without starting or holding it, or its turn fails, breaks or
 *   loses the ask - and a task it held, by its start policy or a wait, never
 *   starts; any other spawn starts at once and asks nothing; the first mate
 *   is asked at most once, and the spawn's answer says which.
 *
 * Every case up to the bound: three merge settings on the spawn (none,
 * autonomy_ask true, autonomy_ask false), three kinds of work (a change in a
 * project, an answer in a project, work with no project), three states of
 * the directions (the merge use on with a heard direction, on with only an
 * unheard one, off with a heard one), the first mate able to answer or not,
 * and, wherever a wake asks, seven ends of its turn. "Reaches placement" is
 * the claim that hands the task to a crewmate; the go each case gave is
 * tracked from the moves the case itself made.
 */
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { KnowledgeService } from "../knowledge/knowledgeService";
import { DecisionStore } from "../storage/decisionStore";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";

fakeCrewTimersEachTest();

const MERGING = ["unset", "merges", "asks"] as const;
const WORK = ["change", "answer", "no-project"] as const;
const DIRECTIONS = ["heard", "unheard", "use-off"] as const;
const SEATS = ["answers", "cannot"] as const;
const TURNS = ["start_now", "hold", "link", "clean", "failed", "broke", "lost"] as const;

type Case = {
  merging: (typeof MERGING)[number];
  work: (typeof WORK)[number];
  directions: (typeof DIRECTIONS)[number];
  seat: (typeof SEATS)[number];
  turn: (typeof TURNS)[number];
};

/** Whether the rule above has the spawn wait for a go, worked out from the case alone. */
const waitsForGo = (c: Omit<Case, "turn">) =>
  c.merging === "unset" && c.work === "change" && c.directions === "heard";

// The end of a turn matters only where a wake asks; elsewhere one end stands for all.
const CASES: Case[] = MERGING.flatMap((merging) =>
  WORK.flatMap((work) =>
    DIRECTIONS.flatMap((directions) =>
      SEATS.flatMap((seat) =>
        (waitsForGo({ merging, work, directions, seat }) && seat === "answers"
          ? TURNS
          : (["clean"] as const)
        ).map((turn) => ({ merging, work, directions, seat, turn })),
      ),
    ),
  ),
);

async function run(c: Case): Promise<string[]> {
  let knowledge: KnowledgeService | undefined;
  const ctx = setup(fakeCrewmate(), {
    knowledge: (registry) => {
      knowledge ??= new KnowledgeService({
        projects: { get: (id) => registry.get(id), list: () => registry.list() },
      });
      return knowledge;
    },
    mergeDecision: (db) => ({
      models: {
        allowsUse: () => c.directions !== "use-off",
        switchMark: () => 0,
        decide: vi.fn(async () => ({})),
      },
      ledger: new DecisionStore(db),
      words: () => "",
      directions: () => [],
    }),
  });
  const { supervisor, tasks, inbox } = ctx;
  let spawned: string | undefined;
  let asks = 0;
  supervisor.setFirstmateHooks({
    notifyOp: (wake, origin, ref) => {
      if (ref === spawned && typeof wake !== "string" && wake.facts?.kind === "ready-start") asks++;
      return inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, ref);
    },
    firstmateCannotAnswer: () => (c.seat === "cannot" ? "your first mate is paused" : undefined),
    retryConverse: vi.fn(),
  });
  const waits = waitsForGo(c);
  // The spawn is its own go unless the rule has it wait; a seat that cannot
  // answer is the start as is from the first moment.
  let go = !waits || c.seat === "cannot";
  let held = false;
  const broken: string[] = [];
  const claim = tasks.starts.claimForDispatch.bind(tasks.starts);
  vi.spyOn(tasks.starts, "claimForDispatch").mockImplementation((...args) => {
    if (args[0] === spawned && !go) broken.push("reached placement with no go");
    if (args[0] === spawned && held) broken.push("a held task reached placement");
    return claim(...args);
  });
  const settle = async () => {
    vi.setSystemTime(Date.now() + 60_000);
    await supervisor.watch.sweepGates(Date.now());
    await tick();
  };

  seedTask(tasks, {
    id: "key",
    title: "Publish the key",
    status: "queued",
    startPolicy: "on-request",
  });
  const repoId =
    c.work === "no-project"
      ? undefined
      : (await ctx.repos.setup({ kind: "init", name: "harbor" })).repo.id;
  // d:d-9yi5fx's item 1 in a project's words; scoped everywhere so work with no project reads it too.
  knowledge?.directions.change({
    op: "add",
    id: "d-harbor-fixes",
    scope: "everywhere",
    text: "A fix for a held batch merges on its own once all its checks pass. Everything else asks first.",
    reason: "The captain said so.",
    ...(c.directions === "unheard" ? {} : { heard: { from: "turn" as const } }),
  });
  const handle = await supervisor.intake.commission({
    title: "Repair the held batch",
    intent:
      c.work === "answer"
        ? { ...intentOf("Find why the batch held."), constraints: [{ kind: "read-only" }] }
        : intentOf("Fix the failing check that holds the batch."),
    ...(repoId ? { repoId } : {}),
    ...(c.merging === "unset" ? {} : { shape: { autonomy_ask: c.merging === "merges" } }),
  });
  spawned = handle.taskId;
  await handle.started;
  await settle();

  const row = inbox
    .allFor(FIRSTMATE_RECIPIENT)
    .find(
      (entry) => entry.ref === spawned && (entry.facts as { kind?: string }).kind === "ready-start",
    );
  if (row && !waits) broken.push("a spawn that needs no go waited for the first mate");
  if (handle.awaitsGo && !row) broken.push("its answer names a go no wake asks for");
  if (!handle.awaitsGo && row) broken.push("its answer says it starts now, but it waits");
  if (row) {
    if (c.turn === "start_now") {
      go = true;
      await supervisor.starts.startQueuedNow(spawned);
    } else if (c.turn === "hold" || c.turn === "link") {
      held = true;
      if (c.turn === "link") tasks.graph.link("key", spawned, "blocks", "firstmate");
      else tasks.updateFields(spawned, { startPolicy: "on-request" }, "firstmate");
      supervisor.hostOps.firstmateTurnEnded([row.id], "clean");
    } else if (c.turn === "lost") {
      go = true;
      inbox.ack([row.id]);
      supervisor.reconcileCutOffs();
    } else {
      go = true;
      supervisor.hostOps.firstmateTurnEnded([row.id], c.turn);
    }
  }
  await settle();
  await settle();

  const status = tasks.get(spawned)?.status;
  if (held && status !== "open") broken.push(`a held task is ${status}`);
  if (!held && status !== "active") broken.push(`it never started (${status})`);
  if (asks > 1) broken.push(`asked ${asks} times`);
  await supervisor.disposeAll();
  return broken;
}

describe("a spawn that left a change's merging unset starts only on the first mate's go", () => {
  it(`holds in every one of the ${CASES.length} cases`, async () => {
    const failures: string[] = [];
    for (const c of CASES) {
      const broken = await run(c);
      if (broken.length)
        failures.push(
          `${c.merging} / ${c.work} / ${c.directions} / ${c.seat} / ${c.turn}: ${broken.join("; ")}`,
        );
    }
    expect(failures).toEqual([]);
  }, 300_000);
});
