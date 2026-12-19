import type { Card } from "@shared/cards";
import { vi } from "vitest";
import { recoverAtBoot } from "../../src/core/bootRecovery";
import type { CrewmateSpec } from "../../src/core/orchestrator/crewSession";
import type { CrewSupervisorOptions } from "../../src/core/orchestrator/crewSupervisorOptions";
import { EMIT_CARD_TOOL } from "../../src/core/pi/cardTool";
import { bindTool } from "../../src/core/session/tools";
import { InboxStore } from "../../src/core/storage/inboxStore";
import { TaskService } from "../../src/core/tasks/taskService";
import { type FakeCrewmate, intentOf, reboot, type setup, tick } from "./crewHarness";

/**
 * A quit in the middle of a message's copies into a task's hand-over folder, and the app's next
 * launch over what it left (docs/inbox.md, "A lane behind a hand-over of files").
 */

/** Every request the crewmate's model was sent, turns and in-turn steers. */
export const heard = (crewmate: FakeCrewmate) => [
  ...crewmate.promptCalls.map((text, n) => ({ text, images: crewmate.promptImageCalls[n] })),
  ...crewmate.steer.mock.calls.map(([text, images]) => ({ text, images })),
];

/** A task whose crewmate ended its first turn and has a decision and a note card up. */
export async function waitingOnCards(h: ReturnType<typeof setup>, crewmate: FakeCrewmate) {
  const { taskId } = await h.supervisor.intake.commission({
    title: "Redesign the settings page",
    intent: intentOf("redesign the settings page"),
  });
  await tick();
  const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
  await emitCard.run({
    title: "Which layout should the settings page use",
    body: "<p>Keep the current layout, or move to two columns.</p>",
    actions: [
      { id: "two", label: "Two columns", default: true },
      { id: "keep", label: "Keep it" },
    ],
  });
  await emitCard.run({ title: "The settings page is drawn", body: "<p>Both columns fit.</p>" });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  const open = h.cardStore.listOpen().filter((entry) => entry.taskId === taskId);
  const decision = open.find((entry) => entry.actions.length > 0) as Card;
  const note = open.find((entry) => entry.actions.length === 0) as Card;
  return { taskId, decision, note };
}

/**
 * Lets the first `arrive` hand-over copies through `deliver` and holds every later one, as a
 * quit leaves them; `release` lets the held ones through.
 */
export function copiesUntil<T extends unknown[], R>(
  arrive: number,
  deliver: (...args: T) => Promise<R>,
) {
  let started = 0;
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const copy = vi.fn(async (...args: T): Promise<R> => {
    started += 1;
    if (started > arrive) await gate;
    return deliver(...args);
  });
  return { copy, started: () => started, release: () => open() };
}

/**
 * The app's next launch over what the last one left, as `services.ts` builds it: the task record
 * opened again, which marks a turn the quit cut interrupted; the rows in flight back on their lanes
 * but those of tasks on a computer that runs work; the crew over them, with `options` such as the
 * computers it reaches; and `boot`, its recovery.
 */
export function nextLaunch(
  h: ReturnType<typeof setup>,
  crewmate: FakeCrewmate,
  options: Partial<CrewSupervisorOptions> = {},
) {
  const tasks = new TaskService({ db: h.db, strict: true });
  const inbox = new InboxStore(h.db);
  inbox.resetInFlight(
    tasks
      .listActive()
      .filter((record) => record.deviceId)
      .map((record) => record.id),
  );
  const open = vi.fn(async () => crewmate);
  const fresh = reboot({ paths: h.paths, db: h.db, workspace: h.workspace, repos: h.repos }, open, {
    tasks,
    inbox,
    ...options,
  });
  const boot = () =>
    recoverAtBoot({
      enteredSafeMode: false,
      jobs: fresh.jobEnds,
      supervisor: fresh,
      inbox,
      now: Date.now,
      broadcastEvent: () => {},
    });
  return { fresh, boot, open };
}
