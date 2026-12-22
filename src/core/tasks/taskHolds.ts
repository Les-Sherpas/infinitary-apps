import { type HoldAction, type HoldOwner, overridePasses } from "@shared/holds";
import type { TaskDelivery, TaskGate, TaskRecord } from "../storage/taskRecords";

type Action = Extract<HoldAction, "close" | "start" | "move" | "merge">;
type Subject = Pick<TaskRecord, "gate" | "status"> & {
  delivery?: Pick<TaskDelivery, "captainWait" | "checkBack" | "override" | "headSha"> | null;
};
type Facts = {
  head?: string;
  passed?: ReadonlySet<string>;
  onStack?: (id: string) => boolean;
  assigned?: boolean;
  job?: () => boolean;
  waitingOn?: () => TaskRecord[];
  approvedBase?: () => boolean;
  tagStartable?: () => boolean;
  requested?: "captain" | "tool";
  restingGate?: TaskGate | null;
};

type Pass =
  | "start_now"
  | "link_tasks.remove"
  | "steer_crewmate"
  | "override.waits"
  | "override.decisions";
type Hold = {
  reason: "gate" | "captain-wait" | "dependency" | "tag" | "assigned" | "job";
  endedBy: HoldOwner;
  calls: Pass[];
  task?: TaskRecord;
};

/** A dropped predecessor never clears a start, even though its work has ended. */
export function blockerCleared(blocker: Pick<TaskRecord, "status">): boolean {
  return blocker.status === "done";
}

export function liveBlocker(blocker: Pick<TaskRecord, "status">): boolean {
  return blocker.status === "open" || blocker.status === "active";
}

/** A timeline event can predate the current gate shape. */
export function isGate<T extends { kind?: unknown }, K extends TaskGate["kind"]>(
  gate: T | null | undefined,
  kind: K,
): gate is T & { kind: K } {
  return gate?.kind === kind;
}

export function gateKind(gate: TaskGate): TaskGate["kind"] {
  return gate.kind;
}

/** Only the sweep of open work spends an allowance reset. A real account hold is a separate fact. */
export function liveGate({ status, gate }: Pick<Subject, "status" | "gate">): TaskGate | null {
  return status === "open" || (status === "active" && !isGate(gate, "quota-reset")) ? gate : null;
}

function gateFor(record: Subject, action: Action, facts: Facts) {
  const gate = liveGate(record);
  if (!gate) return null;
  const card = isGate(gate, "captain") && gate.ref;
  if (action === "move" && card && facts.onStack && !facts.onStack(card)) return null;
  // Explicit Start spends a gate. A required step rests on its own card between event waits.
  if (
    action === "start" &&
    (facts.requested || (facts.restingGate && isGate(gate, facts.restingGate.kind)))
  )
    return null;
  if (action === "merge") {
    if (card && facts.passed?.has(card)) return null;
    const back = record.delivery?.checkBack;
    if (isGate(gate, "at-time") && back && gate.until === back.until) return null;
  }
  return gate;
}

/** Calls pass the named hold only. An override still requires the captain's words at its version. */
export function taskHolds(record: Subject, action: Action, facts: Facts = {}) {
  const holds: Hold[] = [];
  const open = record.status === "open";
  const closing = action === "merge" || action === "close";
  const head = action === "merge" ? facts.head : record.delivery?.headSha;
  const decisionsPassed = closing && overridePasses(record.delivery, "decisions", head);
  const waitsPassed = closing && overridePasses(record.delivery, "waits", head);
  const wait = record.delivery?.captainWait;
  const captainWait =
    closing &&
    !decisionsPassed &&
    !(action === "merge" && wait?.cardId && facts.passed?.has(wait.cardId))
      ? wait
      : undefined;
  if (captainWait)
    holds.push({
      reason: "captain-wait",
      endedBy: "captain",
      calls: open ? ["override.decisions"] : ["steer_crewmate", "override.decisions"],
    });
  let gate = gateFor(record, action, facts);
  if (gate) {
    const captain = isGate(gate, "captain");
    const decision = captain || action === "merge";
    if (decision ? decisionsPassed : waitsPassed) gate = null;
    else
      holds.push({
        reason: "gate",
        endedBy: captain ? "captain" : "outside",
        calls: closing
          ? [decision ? "override.decisions" : "override.waits"]
          : action === "start" && open
            ? ["start_now"]
            : [],
      });
  }
  let blockers: TaskRecord[] = [];
  if (action === "move") {
    if (facts.assigned) holds.push({ reason: "assigned", endedBy: "firstmate", calls: [] });
    // The dead-edge wake only watches open work. A dropped predecessor in the backlog has no mover.
    if (!holds.length)
      blockers = (facts.waitingOn?.() ?? []).filter((task) => open || liveBlocker(task));
    if (!holds.length && !blockers.length && facts.job?.())
      holds.push({ reason: "job", endedBy: "crewmate", calls: [] });
  } else if (action === "start") {
    // The captain's own Start of work already in the backlog is unconditional.
    if (open || facts.requested !== "captain")
      blockers = (facts.waitingOn?.() ?? []).filter((task) => !blockerCleared(task));
    if (open && blockers.length && facts.approvedBase?.()) blockers = [];
    if (open && !blockers.length && facts.tagStartable && !facts.tagStartable())
      holds.push({ reason: "tag", endedBy: "outside", calls: [] });
  } else if (!waitsPassed) blockers = (facts.waitingOn?.() ?? []).filter(liveBlocker);
  for (const task of blockers)
    holds.push({
      reason: "dependency",
      task,
      endedBy:
        task.status === "dropped" ? "firstmate" : task.status === "done" ? "outside" : "crewmate",
      calls: closing ? ["override.waits"] : task.status === "done" ? [] : ["link_tasks.remove"],
    });
  return { holds, gate, captainWait, blockers, decisionsPassed, waitsPassed };
}
