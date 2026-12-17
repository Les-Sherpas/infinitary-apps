import type { RequiredAction } from "@shared/requiredActions";
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// INF-14990, the captain's choice "every step with a command also gets 'I ran
// it myself' ... With the button, the app takes their word instead of the
// command's result" (docs/required-actions.md, "Confirmation and deferral"):
// the captain's own word finishes any step done by hand or by a command, for
// the version their card shows, and never one a device's version confirms; a
// run's exit 0 finishes only a step every part of which a command completes,
// and a device's version only one every part of which it confirms.
//
// This bounded check runs every case on the real task record: a step of one
// or two shared parts completing by hand, by its command or by a device's
// version, each of the three ways to finish it, with its card shown or not.

type Kind = RequiredAction["completion"]["kind"];
type Mode = "confirmed" | "ran" | "checked";
const KINDS: readonly Kind[] = ["manual", "terminal", "device-version"];
const MODES: readonly Mode[] = ["confirmed", "ran", "checked"];

const TERMINAL = { command: "sudo darwin-rebuild switch --flake .#my-mac", on: ["this-mac"] };

function part(kind: Kind): RequiredAction {
  return {
    id: "rebuild",
    sharedId: "rebuild-mac",
    target: "this Mac",
    title: "Rebuild this Mac's system",
    consequence: "Until then this Mac keeps its old system.",
    instructions: ["Run the rebuild, then enter your password."],
    criterion: "darwin-rebuild exits with status 0.",
    prerequisites: [],
    ...(kind === "manual"
      ? { completion: { kind: "manual", label: "I rebuilt it" } }
      : kind === "terminal"
        ? { completion: { kind: "terminal" }, terminal: TERMINAL }
        : { completion: { kind: "device-version", deviceId: "dev-1", minVersion: "0.8.20" } }),
  };
}

/** The rule above, worked out from the case alone. */
function finishes(kinds: readonly Kind[], mode: Mode, shown: boolean): boolean {
  if (mode === "confirmed") return shown && kinds.every((kind) => kind !== "device-version");
  if (mode === "ran") return kinds.every((kind) => kind === "terminal");
  return kinds.every((kind) => kind === "device-version");
}

const RESULT: Record<Mode, string> = {
  confirmed: "Confirmed by you",
  ran: "Ran in your terminal",
  checked: "Checked by your first mate",
};

// A shared step's parts keep one completion, which its filing enforces.
const STEPS: Kind[][] = KINDS.flatMap((kind) => [[kind], [kind, kind]]);
const CASES = STEPS.flatMap((kinds) =>
  MODES.flatMap((mode) => [true, false].map((shown) => ({ kinds, mode, shown }))),
);

describe("who may finish a step (bounded check)", () => {
  it.each(CASES)("parts $kinds, finished as $mode, card shown $shown", ({ kinds, mode, shown }) => {
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true, now: () => 1_000 });
    tasks.delivery.terminalComputers.set(() => [{ id: "this-mac", name: "Studio" }]);
    kinds.forEach((kind, index) => {
      const source = `source-${index}`;
      seedTask(tasks, { id: source, title: `Source ${index}`, status: "completed" });
      tasks.delivery.declareRequiredActions(
        source,
        { cardId: `card-${source}`, offerId: `offer-${source}`, actions: [part(kind)] },
        true,
      );
    });
    const step = tasks.listOpen().find((task) => task.delivery?.captainAction);
    if (!step) throw new Error("the step filed no task");
    expect(step.delivery?.captainAction?.requirements).toHaveLength(kinds.length);
    if (shown) tasks.delivery.presentCaptainAction(step.id);
    const generation = step.delivery?.captainAction?.generation ?? 0;
    const run = { runId: "run-1", computer: "this-mac" };

    const done = tasks.delivery.completeCaptainAction(
      step.id,
      generation,
      mode,
      mode === "ran" ? run : undefined,
    );

    const expected = finishes(kinds, mode, shown);
    expect(done).toBe(expected);
    const row = tasks.get(step.id);
    expect(row?.status).toBe(expected ? "done" : "open");
    if (!expected) return;
    const action = row?.delivery?.captainAction;
    expect(action?.state).toBe(mode === "checked" ? "checked" : "confirmed");
    expect(action?.ran).toEqual(mode === "ran" ? run : undefined);
    // The record's line saying how the step finished, as Tasks shows it.
    expect(tasks.timeline(step.id).map((event) => event.text)).toContain(RESULT[mode]);
  });
});
