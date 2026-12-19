/**
 * A quit in the middle of a steer's picture copies (INF-8095; docs/inbox.md, "A lane behind a
 * hand-over of files"): the steer's row keeps what was still crossing, so the next launch holds
 * its lane and copies them again before the crewmate reads it, and the crewmate gets every
 * picture named by its path. Each case quits the real supervisor after a number of the five
 * copies arrived, builds the next launch over the same database and runs its boot recovery.
 */
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Card, withAnythingElse } from "@shared/cards";
import { placedTaskFolders } from "@shared/work";
import { describe, expect, it, vi } from "vitest";
import {
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
  workComputer,
} from "../../../tests/helpers/crewHarness";
import { solidPng } from "../../../tests/helpers/images";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { keepImages, loadImages } from "../attachments";
import { recoverAtBoot } from "../bootRecovery";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import { InboxStore } from "../storage/inboxStore";
import { TaskService } from "../tasks/taskService";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

fakeCrewTimersEachTest();

const MINI = "mini-device";
const WORDS = "Match all of these";

// Nine different real PNGs: four ride with the words and five cross as copies.
const nine = Array.from({ length: 9 }, (_, n) => ({
  ...solidPng(20 * n, 250 - 20 * n, 90),
  name: `screen-${n + 1}.png`,
}));
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Every request the crewmate's model was sent, turns and in-turn steers. */
const heard = (crewmate: FakeCrewmate) => [
  ...crewmate.promptCalls.map((text, n) => ({ text, images: crewmate.promptImageCalls[n] })),
  ...crewmate.steer.mock.calls.map(([text, images]) => ({ text, images })),
];

/** A task whose crewmate ended its first turn and has a decision and a note card up. */
async function waitingOnCards(h: ReturnType<typeof setup>, crewmate: FakeCrewmate) {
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

type Sent = { taskId: string; decision: Card; note: Card; h: ReturnType<typeof setup> };

/** Each way a message with nine pictures reaches a crewmate, sent and left running. */
const KINDS: [string, (sent: Sent) => void][] = [
  [
    "a Crewmate tab line",
    ({ h, taskId }) =>
      void h.supervisor.steer.steerFromCrewmateTab(taskId, WORDS, { images: nine }),
  ],
  [
    "a card reply",
    ({ h, decision }) => void h.supervisor.cardActions.replyToCard(decision.id, WORDS, nine),
  ],
  [
    "a card choice with words",
    ({ h, decision }) =>
      void h.supervisor.cardActions.act(decision.id, "two", "chrome", {
        answers: withAnythingElse([], WORDS),
        images: nine,
      }),
  ],
  [
    "a note's press with words",
    ({ h, note }) =>
      h.supervisor.pressNote(note.id, undefined, {
        answers: withAnythingElse([], WORDS),
        images: nine,
      }),
  ],
  [
    "a first mate steer awaiting an answer",
    ({ h, taskId }) => {
      const kept = keepImages(randomUUID(), nine);
      h.tasks.capture.openAsk({ id: "ask-layout", text: WORDS, attachments: kept });
      h.tasks.capture.attachAsk(
        "ask-layout",
        taskId,
        "tool:steer_crewmate",
        undefined,
        false,
        true,
      );
      void h.supervisor.steer.steerCrewmate(taskId, WORDS, "firstmate", {
        response: { mode: "expected" },
        images: loadImages(kept),
        attachments: kept,
        asks: ["ask-layout"],
        behind: true,
      });
    },
  ],
];

/**
 * Lets the first `arrive` hand-over copies through `deliver` and holds every later one, as a
 * quit leaves them; `release` lets the held ones through.
 */
function copiesUntil<T extends unknown[], R>(arrive: number, deliver: (...args: T) => Promise<R>) {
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
 * but those of tasks on a computer that runs work; the crew over them; and `boot`, its recovery.
 */
function nextLaunch(
  h: ReturnType<typeof setup>,
  crewmate: FakeCrewmate,
  machines?: CrewSupervisorOptions["machines"],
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
    ...(machines ? { machines } : {}),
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

/**
 * The crewmate's read of the steer: four pictures ride with it, and the other five are each named
 * by the path of a copy whose bytes match.
 */
function expectEveryPicture(crewmate: FakeCrewmate) {
  const read = heard(crewmate).find((request) => request.text.includes(WORDS));
  if (!read) throw new Error("The crewmate never read the steer.");
  expect(read.images?.map((image) => image.data)).toEqual(nine.slice(0, 4).map((p) => p.data));
  expect(read.text).toContain("This message carries 5 more pictures than ride with it.");
  expect(read.text).not.toContain("did not reach your hand-over folder");
  for (const picture of nine.slice(4)) {
    const path = new RegExp(`^- ${picture.name.replace(".", "\\.")}: (/.+)$`, "m").exec(
      read.text,
    )?.[1];
    expect(path, picture.name).toBeTruthy();
    expect(sha(readFileSync(path as string))).toBe(sha(Buffer.from(picture.data, "base64")));
  }
  for (const picture of nine.slice(0, 4)) expect(read.text).not.toContain(`- ${picture.name}:`);
}

describe("a quit while a steer's other pictures cross to a task on this computer", () => {
  // Bounded check: every steer kind, quit after each count of the five copies that can arrive.
  const cases = KINDS.flatMap(([kind, send]) =>
    [0, 1, 2, 3, 4].map((arrived) => [kind, arrived, send] as const),
  );
  it.each(cases)(
    "%s cut off after %i of five copies: the next launch copies them again before the crewmate reads it",
    async (_kind, arrived, send) => {
      const crewmate = fakeCrewmate();
      const h = setup(crewmate);
      const { taskId, decision, note } = await waitingOnCards(h, crewmate);
      const first = copiesUntil(
        arrived,
        h.supervisor.sessions.deliverHandover.bind(h.supervisor.sessions),
      );
      vi.spyOn(h.supervisor.sessions, "deliverHandover").mockImplementation(first.copy);
      const before = heard(crewmate).length;

      send({ h, taskId, decision, note });
      await vi.waitFor(() => expect(first.started()).toBe(arrived + 1));
      await tick();
      expect(
        heard(crewmate)
          .slice(before)
          .some((read) => read.text.includes(WORDS)),
      ).toBe(false);
      await h.supervisor.disposeAll();

      const next = fakeCrewmate();
      const { fresh, boot } = nextLaunch(h, next);
      const second = copiesUntil(0, fresh.sessions.deliverHandover.bind(fresh.sessions));
      vi.spyOn(fresh.sessions, "deliverHandover").mockImplementation(second.copy);
      boot();
      await vi.waitFor(() => expect(second.started()).toBeGreaterThan(0));
      await tick();
      // The lane is held while its copies cross again: the crewmate has read nothing yet.
      expect(heard(next)).toEqual([]);

      second.release();
      await vi.waitFor(() =>
        expect(heard(next).some((read) => read.text.includes(WORDS))).toBe(true),
      );
      expect(second.started()).toBe(5);
      expectEveryPicture(next);
      await fresh.disposeAll();
    },
  );
});

describe("a quit while a steer's other pictures cross to a computer that is away at the next launch", () => {
  // The spec check's order: quit with the computer in reach, launch while it is away, it comes
  // back, the captain sends another line, and only then does the computer catch up.
  it("holds the lane until it is back and its copies arrive, then reads the steer whole before the later line", async () => {
    const mini = scratchDir("infinitary-mini-handover-");
    const toMini = async (_machine: string, _task: string, file: string, from: string) => {
      copyFileSync(from, join(mini, file));
      return join(mini, file);
    };
    const folders = (_machine: string, taskId: string) => placedTaskFolders(mini, taskId);
    const first = copiesUntil(2, toMini);
    const crewmate = fakeCrewmate();
    const h = setup(crewmate, {
      machines: workComputer(MINI, "Studio Mac mini", {
        sourceFile: first.copy,
        takesHandover: () => true,
        folders,
      }),
    });
    const { taskId } = await waitingOnCards(h, crewmate);
    h.tasks.placement.setDevice(taskId, MINI);
    void h.supervisor.steer.steerFromCrewmateTab(taskId, WORDS, { images: nine });
    await vi.waitFor(() => expect(first.started()).toBe(3));
    await h.supervisor.disposeAll();

    let reachable = false;
    const second = copiesUntil(5, toMini);
    const next = fakeCrewmate();
    const factory = {
      backend: "claude" as const,
      controlProfile: CLAUDE_CONTROL_PROFILE,
      open: async () => next,
    };
    const { fresh, boot } = nextLaunch(
      h,
      next,
      workComputer(MINI, "Studio Mac mini", {
        sourceFile: second.copy,
        takesHandover: () => true,
        ready: () => reachable,
        folders,
        factories: () => ({ claude: factory, pi: { ...factory, backend: "pi" as const } }),
      }),
    );
    boot();
    await tick();
    expect(second.started()).toBe(0);

    // Back in reach, before it has caught up: a later line waits behind the cut-off steer.
    reachable = true;
    await fresh.steer.steerFromCrewmateTab(taskId, "Then keep the header");
    await tick();
    expect(heard(next)).toEqual([]);

    fresh.placedCaughtUp([taskId]);
    await vi.waitFor(() =>
      expect(heard(next).some((read) => read.text.includes("Then keep the header"))).toBe(true),
    );
    expect(second.started()).toBe(5);
    const all = heard(next)
      .map((read) => read.text)
      .join("\n");
    expect(all.indexOf(WORDS)).toBeGreaterThanOrEqual(0);
    expect(all.indexOf(WORDS)).toBeLessThan(all.indexOf("Then keep the header"));
    expectEveryPicture(next);
    await fresh.disposeAll();
  });
});

describe("a quit while a steer's other pictures cross to a task in the backlog", () => {
  // A launch forgets which sends a backlog task let through, so the copies it makes again wait
  // for the task's Start with its conversation closed, and that Start reads every picture.
  it("copies them again without opening its conversation, and its Start reads every picture", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await waitingOnCards(h, crewmate);
    h.supervisor.hostOps.moveToBacklog(taskId, { actor: "firstmate", via: "tool", decision: null });
    await tick();
    const first = copiesUntil(2, h.supervisor.sessions.deliverHandover.bind(h.supervisor.sessions));
    vi.spyOn(h.supervisor.sessions, "deliverHandover").mockImplementation(first.copy);
    void h.supervisor.steer.steerFromCrewmateTab(taskId, WORDS, { images: nine });
    await vi.waitFor(() => expect(first.started()).toBe(3));
    await h.supervisor.disposeAll();

    const next = fakeCrewmate();
    const { fresh, boot, open } = nextLaunch(h, next);
    const second = copiesUntil(5, fresh.sessions.deliverHandover.bind(fresh.sessions));
    vi.spyOn(fresh.sessions, "deliverHandover").mockImplementation(second.copy);
    boot();
    await vi.waitFor(() => expect(second.started()).toBe(5));
    await tick();
    expect(open).not.toHaveBeenCalled();
    expect(heard(next)).toEqual([]);

    await fresh.starts.startQueuedNow(taskId);
    await vi.waitFor(() =>
      expect(heard(next).some((read) => read.text.includes(WORDS))).toBe(true),
    );
    expectEveryPicture(next);
    await fresh.disposeAll();
  });
});
