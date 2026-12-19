import type { CallLive, CallStarted } from "@shared/liveVoice";
import { describe, expect, it } from "vitest";
import { CallsOverLink, callsHere } from "./callsHere";

/** These connections carry no window's start, so nothing ever asks the first mate to end a call. */
const noEnd = (callId: string): Promise<unknown> =>
  expect.fail(`asked the first mate to end ${callId} with no window gone`);

// A window's side ends every call its connection to the first mate carried when that connection
// closes, since the first mate's word of that end cannot arrive over it (docs/live-voice.md, "A
// call"): the window hears each such call end once, as listener-gone, and the microphone is
// allowed only while a call is on over an open connection.

type Step =
  | { kind: "on" | "ended" | "audio"; link: 0 | 1; call: string }
  | { kind: "dropped"; link: 0 | 1 };

const STEPS: readonly Step[] = [
  { kind: "on", link: 0, call: "a" },
  { kind: "audio", link: 0, call: "a" },
  { kind: "ended", link: 0, call: "a" },
  { kind: "on", link: 0, call: "b" },
  { kind: "dropped", link: 0 },
  { kind: "on", link: 1, call: "c" },
  { kind: "dropped", link: 1 },
];

const LONGEST = 5;

function payload(step: Exclude<Step, { kind: "dropped" }>): CallLive {
  if (step.kind === "audio") return { kind: "audio", callId: step.call, pcm: "AAAA" };
  return step.kind === "on"
    ? { kind: "state", callId: step.call, state: "live" }
    : { kind: "state", callId: step.call, state: "ended", ended: "hung-up" };
}

function* orders(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const before of orders(length - 1)) for (const step of STEPS) yield [...before, step];
}

const linkOf = (call: string): 0 | 1 => (call === "c" ? 1 : 0);

/** Each link's ended notices the window should hear, sorted, since a drop ends its calls in no promised order: at each drop, the link's calls on just before it. */
function endsHeard(steps: readonly Step[]): [string[], string[]] {
  const ends: [string[], string[]] = [[], []];
  steps.forEach((step, at) => {
    if (step.kind !== "dropped") return;
    for (const call of callsOn(steps.slice(0, at)))
      if (linkOf(call) === step.link) ends[step.link].push(call);
  });
  return [ends[0].sort(), ends[1].sort()];
}

/** The calls on after these steps, read off the steps alone: the last word about a call, or its link's drop. */
function callsOn(steps: readonly Step[]): Set<string> {
  const on = new Set<string>();
  for (const call of ["a", "b", "c"]) {
    const last = steps.findLast((step) =>
      step.kind === "dropped"
        ? step.link === linkOf(call)
        : step.call === call && step.kind !== "audio",
    );
    if (last?.kind === "on") on.add(call);
  }
  return on;
}

describe("a call over a connection that closes", () => {
  it("tells the window each call its connection carried ended, once, and allows the microphone exactly while a call is on over an open connection, in every order of up to five events on two connections", () => {
    let tried = 0;
    for (let length = 1; length <= LONGEST; length += 1)
      for (const steps of orders(length)) {
        tried += 1;
        const windows: [CallLive[], CallLive[]] = [[], []];
        const links = [
          new CallsOverLink((live) => windows[0].push(live), noEnd),
          new CallsOverLink((live) => windows[1].push(live), noEnd),
        ] as const;
        for (const step of steps)
          if (step.kind === "dropped") links[step.link].dropped();
          else links[step.link].heard(payload(step));
        const allowed = callsHere.live;
        const ended = windows.map((pushes) =>
          pushes
            .flatMap((live) =>
              live.kind === "state" && live.ended === "listener-gone" ? [live.callId] : [],
            )
            .sort(),
        );
        if (JSON.stringify(ended) !== JSON.stringify(endsHeard(steps)))
          expect.fail(`windows heard ${JSON.stringify(ended)} end after ${JSON.stringify(steps)}`);
        for (const link of links) link.dropped();
        if (allowed !== callsOn(steps).size > 0)
          expect.fail(
            `microphone ${allowed ? "allowed" : "refused"} after ${JSON.stringify(steps)}`,
          );
        if (callsHere.live) expect.fail(`microphone still allowed after ${JSON.stringify(steps)}`);
      }
    expect(tried).toBe(7 + 7 ** 2 + 7 ** 3 + 7 ** 4 + 7 ** 5);
  });

  it("tells the window its call ended, once, and no other connection's call", () => {
    const heard: CallLive[][] = [[], []];
    const mine = new CallsOverLink((live) => heard[0]?.push(live), noEnd);
    const other = new CallsOverLink((live) => heard[1]?.push(live), noEnd);
    mine.heard({ kind: "state", callId: "a", state: "live" });
    other.heard({ kind: "state", callId: "c", state: "live" });
    mine.dropped();
    mine.dropped();
    expect(heard[0]).toEqual([
      { kind: "state", callId: "a", state: "live" },
      { kind: "state", callId: "a", state: "ended", ended: "listener-gone" },
    ]);
    expect(heard[1]).toEqual([{ kind: "state", callId: "c", state: "live" }]);
    other.dropped();
  });
});

// INF-15583, from docs/live-voice.md, "A call": a call ends when the window goes. A window reaches
// the first mate over a connection that outlives it - the local door on the first mate's own
// computer, or the link of a view of another's - so the first mate hears the connection, never the
// window, as the call's listener, and this side asks for the end. The first mate below keeps one
// call at a time, refuses a start while one is on, and sends its frames in order, as the
// connection's outbox keeps small frames.

type Who = "A" | "B";
type Event =
  | { kind: "ask"; who: Who }
  | { kind: "open" }
  | { kind: "deliver" }
  | { kind: "gone"; who: Who }
  | { kind: "voice-ends" }
  | { kind: "dropped" };

const EVENTS: readonly Event[] = [
  { kind: "ask", who: "A" },
  { kind: "ask", who: "B" },
  { kind: "open" },
  { kind: "deliver" },
  { kind: "gone", who: "A" },
  { kind: "gone", who: "B" },
  { kind: "voice-ends" },
  { kind: "dropped" },
];

type Situation =
  | "went before its start was answered"
  | "went while its call was on"
  | "refused as busy"
  | "dropped with a call on";

type Frame = { kind: "push"; live: CallLive } | { kind: "answer"; who: Who; started: CallStarted };
type MateCall = { id: string; owner: Who; on: boolean; opened: boolean };

/** The first mate's side of the connection, as `Calls` and the connection behave. */
class FirstMate {
  readonly calls: MateCall[] = [];
  frames: Frame[] = [];
  closed = false;

  start(who: Who): void {
    if (this.calls.some((call) => call.on)) {
      this.frames.push({ kind: "answer", who, started: { started: false, reason: "busy" } });
      return;
    }
    const call: MateCall = {
      id: `call-${this.calls.length + 1}`,
      owner: who,
      on: true,
      opened: false,
    };
    this.calls.push(call);
    this.frames.push({
      kind: "push",
      live: { kind: "state", callId: call.id, state: "connecting" },
    });
  }

  /** The oldest call still opening hears from its voice; one ended meanwhile answers that it was hung up. */
  open(): void {
    const call = this.calls.find((one) => !one.opened);
    if (!call) return;
    call.opened = true;
    if (!call.on) {
      const started: CallStarted = { started: false, reason: "hung-up" };
      this.frames.push({ kind: "answer", who: call.owner, started });
      return;
    }
    this.frames.push({ kind: "push", live: { kind: "state", callId: call.id, state: "live" } });
    this.frames.push({
      kind: "answer",
      who: call.owner,
      started: { started: true, callId: call.id },
    });
  }

  end(callId: string, ended: "hung-up" | "provider-closed"): void {
    const call = this.calls.find((one) => one.id === callId);
    if (!call?.on) return;
    call.on = false;
    this.frames.push({ kind: "push", live: { kind: "state", callId, state: "ended", ended } });
  }

  close(): void {
    this.closed = true;
    for (const call of this.calls) call.on = false;
    this.frames = [];
  }
}

/** Lets every answer this side has been handed run to its end. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) await null;
}

type Run = {
  mate: FirstMate;
  gone: Set<Who>;
  /** Each end this side asked for, and whether the window that started that call had gone by then. */
  ends: { callId: string; ownerGone: boolean }[];
  /** What the first mate answered each window's start, and what the window was handed. */
  sent: Map<Who, CallStarted>;
  handed: Map<Who, unknown>;
  link: CallsOverLink;
  /** The situations the rule turns on that these events reached, read off the first mate's side. */
  reached: Set<Situation>;
};

function valid(run: Run, asked: Set<Who>, event: Event): boolean {
  const { mate, gone } = run;
  switch (event.kind) {
    case "ask":
      return !mate.closed && !gone.has(event.who) && !asked.has(event.who);
    case "open":
      return !mate.closed && mate.calls.some((call) => !call.opened);
    case "deliver":
      return !mate.closed && mate.frames.length > 0;
    case "gone":
      return !gone.has(event.who);
    case "voice-ends":
      return !mate.closed && mate.calls.some((call) => call.on);
    case "dropped":
      return !mate.closed;
  }
}

/**
 * Plays the events on a fresh connection, then lets everything still on its
 * way arrive unless `arrive` is false; null when one of them cannot happen there.
 */
async function play(events: readonly Event[], arrive = true): Promise<Run | null> {
  const mate = new FirstMate();
  const gone = new Set<Who>();
  const asked = new Set<Who>();
  const leaving: Record<Who, (() => void)[]> = { A: [], B: [] };
  const answering = new Map<
    Who,
    { resolve: (answer: unknown) => void; reject: (error: Error) => void }
  >();
  const ends: Run["ends"] = [];
  const link = new CallsOverLink(
    () => {},
    async (callId) => {
      if (mate.closed) throw new Error("The connection is closed.");
      const call = mate.calls.find((one) => one.id === callId);
      ends.push({ callId, ownerGone: call !== undefined && gone.has(call.owner) });
      mate.end(callId, "hung-up");
    },
  );
  const reached = new Set<Situation>();
  const run: Run = { mate, gone, ends, sent: new Map(), handed: new Map(), link, reached };
  for (const event of events) {
    if (!valid(run, asked, event)) {
      link.dropped();
      return null;
    }
    if (event.kind === "ask") {
      const { who } = event;
      asked.add(who);
      void link
        .start(
          () =>
            new Promise((resolve, reject) => {
              answering.set(who, { resolve, reject });
              mate.start(who);
            }),
          { onGone: (listener) => leaving[who].push(listener) },
        )
        .then(
          (answer) => run.handed.set(who, answer),
          () => run.handed.set(who, "refused"),
        );
    } else if (event.kind === "open") mate.open();
    else if (event.kind === "deliver") deliver(run, answering);
    else if (event.kind === "gone") {
      if (asked.has(event.who) && !run.sent.has(event.who))
        reached.add("went before its start was answered");
      if (mate.calls.some((call) => call.on && call.opened && call.owner === event.who))
        reached.add("went while its call was on");
      gone.add(event.who);
      for (const listener of leaving[event.who].splice(0)) listener();
    } else if (event.kind === "voice-ends") {
      const call = mate.calls.find((one) => one.on);
      if (call) mate.end(call.id, "provider-closed");
    } else {
      if (mate.calls.some((call) => call.on)) reached.add("dropped with a call on");
      mate.close();
      for (const { reject } of answering.values()) reject(new Error("The connection is closed."));
      answering.clear();
      link.dropped();
    }
    await settle();
  }
  // Everything still on its way arrives, and every voice still opening answers.
  while (
    arrive &&
    !mate.closed &&
    (mate.frames.length > 0 || mate.calls.some((call) => !call.opened))
  ) {
    while (mate.frames.length > 0) deliver(run, answering);
    mate.open();
    await settle();
  }
  return run;
}

function deliver(
  run: Run,
  answering: Map<Who, { resolve: (answer: unknown) => void; reject: (error: Error) => void }>,
): void {
  const frame = run.mate.frames.shift();
  if (!frame) return;
  if (frame.kind === "push") run.link.heard(frame.live);
  else {
    run.sent.set(frame.who, frame.started);
    answering.get(frame.who)?.resolve(frame.started);
    answering.delete(frame.who);
  }
}

const LONGEST_ORDER = 9;

describe("a call whose window goes while its connection to the first mate stays", () => {
  it("is ended at the first mate once, for the window that started it alone, in every order of up to nine events from two windows", async () => {
    const reached = new Set<Situation>();
    const explore = async (events: Event[]): Promise<void> => {
      const run = await play(events);
      if (!run) return;
      for (const situation of run.reached) reached.add(situation);
      if ([...run.sent.values()].some((started) => !started.started && started.reason === "busy"))
        reached.add("refused as busy");
      const order = JSON.stringify(events);
      const { mate, gone, ends, sent, handed, link } = run;
      for (const end of ends)
        if (!end.ownerGone)
          expect.fail(`ended ${end.callId} with its window still here after ${order}`);
      const ended = ends.map((end) => end.callId);
      if (new Set(ended).size !== ended.length) expect.fail(`ended a call twice after ${order}`);
      for (const call of mate.calls)
        if (call.on && gone.has(call.owner))
          expect.fail(`${call.id} stayed on after window ${call.owner} went, after ${order}`);
      if (callsHere.live !== mate.calls.some((call) => call.on))
        expect.fail(`microphone ${callsHere.live ? "allowed" : "refused"} after ${order}`);
      for (const [who, started] of sent)
        if (JSON.stringify(handed.get(who)) !== JSON.stringify(started))
          expect.fail(`window ${who} was handed ${JSON.stringify(handed.get(who))} after ${order}`);
      link.dropped();
      if (events.length < LONGEST_ORDER)
        for (const event of EVENTS) await explore([...events, event]);
    };
    await explore([]);
    expect(callsHere.live).toBe(false);
    expect([...reached].sort()).toEqual([
      "dropped with a call on",
      "refused as busy",
      "went before its start was answered",
      "went while its call was on",
    ]);
  });

  it("is ended as soon as the first mate names it, before its voice opens, when its window goes while it connects", async () => {
    const run = await play(
      [{ kind: "ask", who: "A" }, { kind: "deliver" }, { kind: "gone", who: "A" }],
      false,
    );
    try {
      expect(run?.ends).toEqual([{ callId: "call-1", ownerGone: true }]);
      expect(run?.mate.calls).toEqual([{ id: "call-1", owner: "A", on: false, opened: false }]);
    } finally {
      run?.link.dropped();
    }
  });
});
