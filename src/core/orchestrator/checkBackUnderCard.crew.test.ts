/**
 * A crewmate's check-back wakes it at its time while its own decision card
 * still waits on the captain (#1318: the captain replied under a crewmate's
 * decision asking for it to come back in a couple of hours, the crewmate
 * set a two-hour check-back, and nothing woke it; INF-13176's plan, part
 * check-back-wakes-under-card, with the captain's pick to wake it anyway).
 * This is INF-13116's case A: a real CrewSupervisor through the crew harness
 * on the host's one clock. The crewmate shows its card, answers the
 * captain's thread message and reports through its own tools, and the test
 * reads what reached the crewmate, the stack and the task's Waiting on you.
 */
import type { Card } from "@shared/cards";
import { nowGroupOf } from "@shared/nowPanel";
import { describe, expect, it } from "vitest";
import {
  askedOn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
} from "../../../tests/helpers/crewHarness";
import {
  idleLadderHarness,
  minutes,
  settle,
  wakesThroughInbox,
} from "../../../tests/helpers/idleLadderHarness";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { REPLY_TOOL, REPORT_TOOL } from "../pi/crewmateTaskTools";
import { bindTool } from "../session/tools";
import { TaskProtocol } from "../tasks/taskProtocol";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

const QUESTION = {
  id: "windows-check",
  title: "Run the Windows check on your runner?",
  body: "<p>The check runs on your Windows runner.</p>",
  asking: true,
  continues: true,
  actions: [
    { id: "run", label: "Run it", default: true },
    { id: "not-now", label: "Not now", declines: true },
  ],
};
/** The captain's words, as #1318 put them. */
const LATER = "bring this back in a couple of hours";
/** The opening of the steer a timed wait's end sends (`timedWaitOver`). */
const TIME_HAS_COME = "The time this task was waiting for has come";

describe("a crewmate's check-back while its decision card waits on the captain", () => {
  const { clock, clockedSetup } = idleLadderHarness();

  it("wakes the crewmate once at +120 minutes, leaving the card up and the task in Waiting on you", async () => {
    const crewmate = fakeCrewmate();
    const h = wakesThroughInbox(clockedSetup(crewmate));
    const { taskId } = await h.supervisor.intake.commission({
      title: "Run the Windows check",
      intent: intentOf("run the Windows check on my runner, asking me first"),
    });
    await settle();
    const spec = h.specs.at(-1) as CrewmateSpec;
    const endTurn = async () => {
      crewmate.emit({ type: "turn_end", taskId });
      crewmate.finishPrompt();
      await settle();
    };
    const sweep = async (at: number) => {
      clock.now = at;
      h.supervisor.watch.reconcileIdle(clock.now);
      await h.supervisor.watch.sweepGates(clock.now);
      await settle();
    };
    const heard = () =>
      [...crewmate.promptCalls, ...crewmate.steer.mock.calls.map((call) => String(call[0]))].filter(
        (words) => words.includes(TIME_HAS_COME),
      );
    const protocol = new TaskProtocol({
      tasks: h.tasks,
      repos: h.repos,
      cards: {
        listOpen: () => h.cardStore.listOpen(),
        snapshot: () => h.supervisor.cards.snapshot(),
      },
      broadcastEvent: () => {},
      emit: () => {},
    });
    const waiting = () => nowGroupOf(protocol.detail(taskId) as never) === "waiting";

    await bindTool(EMIT_CARD_TOOL, spec).run(QUESTION);
    await endTurn();
    const card = h.supervisor.cards.snapshot().find((entry) => entry.taskId === taskId) as Card;
    const shown = () => h.supervisor.cards.snapshot().find((entry) => entry.id === card.id);

    h.supervisor.cardActions.replyToCard(card.id, LATER);
    await settle();
    await bindTool(REPLY_TOOL, spec).run({
      card_id: card.id,
      text: "I look again in two hours; the card stays up for your answer.",
      answers_message: askedOn(h.supervisor, card.id),
    });
    const reportedAt = clock.now;
    await bindTool(REPORT_TOOL, spec).run({
      text: "Waiting on the captain's answer on the Windows check card.",
      summary: "Waiting on the Windows check card",
      check_back: { minutes: 120, waiting_for: "the captain's see-it-later ask" },
    });
    await endTurn();
    expect(h.tasks.get(taskId)?.gate).toMatchObject({ kind: "captain", ref: card.id });
    expect(waiting()).toBe(true);

    await sweep(reportedAt + minutes(119));
    expect(heard()).toEqual([]);

    await sweep(reportedAt + minutes(120));
    expect(heard()).toHaveLength(1);
    expect(heard()[0]).toContain(`${TIME_HAS_COME} (the captain's see-it-later ask).`);
    expect(heard()[0]).toContain(
      `Your card "${QUESTION.title}" is still up and waits on the captain`,
    );
    expect(heard()[0]).toContain("asks nothing of them");
    // The gate and the card stay the captain's.
    expect(h.tasks.get(taskId)?.gate).toMatchObject({ kind: "captain", ref: card.id });
    expect(shown()?.actions.map((action) => action.id)).toEqual(
      card.actions.map((action) => action.id),
    );
    expect(shown()?.actions).not.toEqual([]);
    expect(waiting()).toBe(true);

    // One wake for the check-back: later sweeps send nothing more.
    await sweep(reportedAt + minutes(121));
    await sweep(reportedAt + minutes(180));
    expect(heard()).toHaveLength(1);
  });
});
