import { judgeStay } from "@shared/workStay";
import { describe, expect, it } from "vitest";
import { heardStay } from "../placed/stays";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// Intent: the stay number (INF-15979, part "stay-number" of INF-15289's approved plan;
// docs/helper.md, "A task's stay"). The home alone numbers a task's stays: one more when
// it first starts on a computer and at a move's one commit; and each side passes only the
// stay it holds, refusing or dropping any other, a computer clearing an ended stay for a
// later one.

const TASK = "meter-units";
/** Two computers that run work, and null for the first mate's computer. */
const COMPUTERS = ["mini", "studio", null] as const;
type Computer = (typeof COMPUTERS)[number];
type Step =
  | { kind: "start"; on: Computer }
  | { kind: "commit"; to: Computer }
  | { kind: "takeOver" }
  | { kind: "account" };
const STEPS: readonly Step[] = [
  ...COMPUTERS.map((on) => ({ kind: "start" as const, on })),
  ...COMPUTERS.map((to) => ({ kind: "commit" as const, to })),
  { kind: "takeOver" },
  // A record change that is no stay's: it never moves the number.
  { kind: "account" },
];
/** Every sequence of up to this many steps, after the task's first start. */
const BOUND = 4;

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step];
}

/** Runs `step` on the real record; a refused step, as a commit to where it runs, changes nothing. */
function run(tasks: TaskService, id: string, step: Step): void {
  try {
    if (step.kind === "start") {
      tasks.placement.setDevice(id, step.on);
      tasks.starts.dispatch(id, {
        workspace: { repoDir: "/work/meter", worktreeDir: "", branch: "inf/meter-units" },
        accountId: null,
        assignee: "crewmate",
      });
    } else if (step.kind === "commit") {
      const from = tasks.get(id)?.deviceId ?? "home";
      const move = {
        from,
        to: step.to ?? "home",
        by: "captain" as const,
        at: 1,
        phase: "retiring" as const,
      };
      tasks.placement.commitComputerMove(id, {
        deviceId: step.to,
        repoDir: "/work/meter",
        worktreeDir: "",
        branch: "inf/meter-units",
        move,
        actor: "captain",
        text: "moved",
      });
    } else if (step.kind === "takeOver") tasks.placement.takeOverHere(id, { worktreeDir: "" });
    else tasks.placement.setAccountId(id, "acct_meter");
  } catch {
    // Refused: the stay stays as it was, which the expected count says too.
  }
}

/** The stay the rule gives after `steps`, worked out from the steps alone. */
function expected(steps: readonly Step[]): { stay: number; on: Computer } {
  let stay = 0;
  let on: Computer | undefined;
  let runsOn: Computer = null;
  for (const step of steps) {
    if (step.kind === "start") {
      runsOn = step.on;
      // Its first start, or a start on a computer its stay is not on.
      if (stay === 0 || on !== step.on) {
        stay += 1;
        on = step.on;
      }
    } else if (step.kind === "commit") {
      // A commit to where it already runs is refused.
      if (runsOn === step.to) continue;
      runsOn = step.to;
      stay += 1;
      on = step.to;
    } else if (step.kind === "takeOver") {
      runsOn = null;
      stay += 1;
      on = null;
    }
  }
  return { stay, on: on ?? null };
}

describe("a task's stay number (INF-15979)", () => {
  it(`advances by exactly one at a first start on a computer, a commit and a take-over, and at nothing else, for every sequence of up to ${BOUND} steps (bounded check)`, () => {
    // One record per case, each its own task.
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => 1 });
    let cases = 0;
    for (const first of COMPUTERS)
      for (let length = 0; length <= BOUND; length += 1)
        for (const tail of sequences(length)) {
          const steps: Step[] = [{ kind: "start", on: first }, ...tail];
          const id = `${TASK}-${cases}`;
          seedTask(tasks, { id, title: "Show meter units", status: "queued" });
          for (const step of steps) run(tasks, id, step);
          expect(tasks.placement.stayOf(id), JSON.stringify(steps)).toEqual(expected(steps));
          cases += 1;
        }
    // 3 first starts × (1 + 8 + 8² + 8³ + 8⁴) sequences.
    expect(cases).toBe(3 * 4681);
  });

  it("passes only the stay a side holds or none named; the home refuses every other, and a computer refuses an earlier one and clears for a later one (bounded check)", () => {
    for (let held = 0; held <= 6; held += 1)
      for (const named of [undefined, 1, 2, 3, 4, 5, 6, 7]) {
        const home = heardStay(TASK, held, named);
        const computer = judgeStay(held, named);
        const words = `held ${held}, named ${named}`;
        if (named === undefined) {
          expect(home.kind, words).toBe("unnamed");
          expect(computer.kind, words).toBe("unnamed");
          continue;
        }
        // The home with no number reads what it hears as before stays.
        expect(home.kind, words).toBe(held === 0 ? "unnamed" : judgedAs(held, named));
        expect(computer.kind, words).toBe(judgedAs(held, named));
      }
  });
});

function judgedAs(held: number, named: number): "current" | "earlier" | "later" {
  if (named === held) return "current";
  return named < held ? "earlier" : "later";
}
