import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it } from "vitest";
import { walkedHeld } from "../../../tests/helpers/heldWalk";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { WorkspaceService } from "../workspace/workspaceService";
import { ClosedTaskFiles } from "./closedTaskFiles";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

/**
 * The pass's rule (docs/task-retention.md, "A closed task's leftover
 * files"), checked over seeded random histories of the real pass: after
 * each pass, a task's leftover files are gone exactly when some pass so far
 * ran at least a week after its close while nothing live built on it,
 * through closed intermediates, links, bases and retries. INF-15578's
 * closed-task part stopped the pass reading again the tasks live work
 * still holds; the same tasks must clear at the same passes.
 */

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** The week docs/task-retention.md names, typed here rather than read from the code under test. */
const WEEK = 7 * DAY;
const SEED = 15578;
const CASES = 30;
const STEPS = 60;

/** Mulberry32: an even spread over small ranges, which a power-of-two LCG's low bits lack. */
function random(seed: number) {
  let state = seed >>> 0;
  return (n: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

async function runCase(
  seed: number,
): Promise<{ passes: number; cleared: number; held: number; released: number }> {
  const pick = random(seed);
  const paths = appPathsFor(scratchDir("infinitary-closed-rule-"));
  let now = 1000 * DAY;
  const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => now, strict: true });
  const workspace = new WorkspaceService(paths, {
    pool: false,
    deleteTree: (dir) => rm(dir, { recursive: true, force: true }),
  });
  const files = new ClosedTaskFiles({
    paths,
    tasks,
    deleteInBackground: (dir) => workspace.deleteInBackground(dir),
    now: () => now,
  });
  const all: { id: string; key: string }[] = [];
  const live: string[] = [];
  /** Tasks some pass found a week past their close and held by nothing live. */
  const mayGo = new Set<string>();
  /** Tasks a pass found a week past their close but held. */
  const wasHeld = new Set<string>();
  let passes = 0;
  let heldAtSomePass = 0;
  let released = 0;

  const evidence = (id: string) => join(paths.crewmatesDir, id, "evidence", "after.png");
  const plant = (id: string) => {
    mkdirSync(join(paths.crewmatesDir, id, "evidence"), { recursive: true });
    writeFileSync(evidence(id), id);
  };
  // How work names an earlier task: its id, its key, or its key as a person typed it.
  const nameOf = (task: { id: string; key: string }) =>
    [task.id, task.key, ` ${task.key.toLowerCase()}\n`][pick(3)] as string;
  const recent = () => all[all.length - 1 - pick(Math.min(all.length, 8))] as (typeof all)[0];
  const shapeOn = (): WorkShape | undefined => {
    if (all.length === 0 || pick(2) === 0) return undefined;
    return pick(4) === 0
      ? { kind: "fix", escalate_from: nameOf(recent()) }
      : { kind: "implement", basis: nameOf(recent()) };
  };
  const filed = (id: string) => {
    const record = tasks.get(id) as { id: string; key: string };
    all.push({ id: record.id, key: record.key });
    plant(id);
  };

  for (let step = 0; step < STEPS; step += 1) {
    const move = pick(10);
    const id = `t-${step}`;
    if (move === 0 || all.length < 3) {
      seedTask(tasks, { id, title: id, status: "cancelled", shape: shapeOn() });
      filed(id);
    } else if (move === 1) {
      tasks.create({
        id,
        title: id,
        prompt: "Build on earlier work",
        repoId: null,
        startPolicy: "on-request",
        shape: shapeOn() ?? null,
      });
      filed(id);
      live.push(id);
    } else if (move === 2 && live.length > 0) {
      const [closing] = live.splice(pick(live.length), 1) as [string];
      tasks.close(closing, { status: "dropped", reason: "cancelled", actor: "captain" });
    } else if (move === 3) {
      const a = recent();
      const b = recent();
      const type = (["discovered-from", "blocks", "replaced-by"] as const)[pick(3)] ?? "blocks";
      if (a.id !== b.id) {
        try {
          tasks.graph.link(a.id, b.id, type, "host");
        } catch {
          // A wait that would close a cycle is refused, as the app refuses it.
        }
      }
    } else if (move === 4) {
      const links = tasks.graph.linksTouching(all.map((task) => task.id));
      const link = links[pick(Math.max(links.length, 1))];
      if (link) tasks.graph.unlink(link.fromId, link.toId, link.type, "host");
    } else if (move === 5) {
      const from = recent();
      const to = recent();
      if (from.id !== to.id)
        tasks.turns.recordEscalation({ from, to, attempt: 2, tier: "premium" });
    } else if (move <= 7) {
      now += [HOUR, DAY, 3 * DAY, WEEK][pick(4)] as number;
    } else {
      await files.sweep();
      await workspace.deletionsSettled();
      passes += 1;
      const held = walkedHeld(tasks);
      for (const task of all) {
        const record = tasks.get(task.id);
        if (!record || record.closedAt === null || TaskService.isClosed(record) === false) continue;
        if (now - record.closedAt < WEEK) continue;
        if (held.has(task.id)) {
          heldAtSomePass += 1;
          wasHeld.add(task.id);
        } else if (!mayGo.has(task.id)) {
          mayGo.add(task.id);
          if (wasHeld.has(task.id)) released += 1;
        }
      }
      for (const task of all) {
        expect(
          existsSync(evidence(task.id)),
          `seed ${seed}, pass ${passes}: ${task.id} ${mayGo.has(task.id) ? "should have gone" : "should stay"}`,
        ).toBe(!mayGo.has(task.id));
      }
    }
  }
  return { passes, cleared: mayGo.size, held: heldAtSomePass, released };
}

describe("which closed tasks' leftover files each pass clears", () => {
  it("clears exactly the tasks a week past their close that nothing live builds on", async () => {
    const totals = { passes: 0, cleared: 0, held: 0, released: 0 };
    for (let index = 0; index < CASES; index += 1) {
      const result = await runCase(SEED + index);
      totals.passes += result.passes;
      totals.cleared += result.cleared;
      totals.held += result.held;
      totals.released += result.released;
    }
    console.info(JSON.stringify({ intent: "INF-15578 closed-task pass", ...totals }));
    // The histories reach every side of the rule: tasks that went, aged
    // tasks kept by live work, and kept tasks that went once their holder let go.
    expect(totals.cleared).toBeGreaterThan(100);
    expect(totals.held).toBeGreaterThan(100);
    expect(totals.released).toBeGreaterThan(5);
  }, 120_000);
});
