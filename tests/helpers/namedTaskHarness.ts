/**
 * The named-task wake as the crew watch wires it (`CrewWatch`), over the
 * real card service, task service and inbox on one database: the look reads
 * open cards, their authors' revisions, the task record and the inbox's
 * once-names, and each wake is recorded on the author's lane the way
 * `CrewSteer.cardAuthorWake` records it - a crewmate's steer row with its
 * once-name (`enqueueSteerOnce`), the first mate's wake (`enqueueWake`).
 * A test drives the clock, the cards and the tasks, then calls `look`.
 */
import type { EmittedCardInput } from "../../src/core/session/tools";
import { CardService } from "../../src/core/orchestrator/cardService";
import { NamedTaskWakes } from "../../src/core/orchestrator/namedTaskWakes";
import type { TypedWake } from "../../src/core/orchestrator/wakes";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../src/core/storage/inboxStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import type { TaskService } from "../../src/core/tasks/taskService";
import { setup } from "./cardServiceHarness";

export type HeardWake = { lane: string; wake: TypedWake & { once: string } };

export function namedTaskHarness(start = 1_000) {
  let clock = start;
  const now = () => clock;
  const base = setup(undefined, now);
  const inbox = new InboxStore(base.db, { now });
  const cards: CardService = base.make();
  const heard: HeardWake[] = [];
  const wakes = new NamedTaskWakes({
    openCards: () => cards.values(),
    revisedAt: (card) => cards.authorRevisedAt(card),
    tasksByKey: (keys) => base.tasks.getManyByKey(keys),
    woken: (ref, once) => inbox.woken(ref, once),
    wake: (to, wake, ref) => {
      if (to.lane === "crewmate") inbox.enqueueSteerOnce(to.taskId, wake);
      else inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, "agent", ref);
      heard.push({ lane: to.lane === "crewmate" ? to.taskId : FIRSTMATE_RECIPIENT, wake });
    },
  });
  return {
    ...base,
    inbox,
    cards,
    heard,
    look: (changed?: readonly string[]) => wakes.look(changed),
    /** Move the clock on, as the next thing that happens happens later. */
    tick: (ms = 1_000) => {
      clock += ms;
      return clock;
    },
    now,
    emit: (taskId: string, input: EmittedCardInput) =>
      cards.emitCrewmateCard(taskId, input, "Crewmate", "model"),
  };
}

/** A started crewmate task, a task that waits for the captain's Start, and their keys. */
export function seedAuthorAndNamed(tasks: TaskService) {
  const author = seedTask(tasks, {
    id: "guidance",
    title: "Draft design guidance for PR #2043's contributor",
    status: "running",
  });
  const named = seedTask(tasks, {
    id: "follow-up",
    title: "Build the design guidance the contributor asked for",
    status: "queued",
  });
  const basis = seedTask(tasks, {
    id: "basis",
    title: "Land the card layout the guidance builds on",
    status: "running",
  });
  return { author, named, basis };
}
