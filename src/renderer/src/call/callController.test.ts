import { CALL_AUDIO_IN_RATE, CALL_AUDIO_OUT_RATE, type CallEnd } from "@shared/liveVoice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lendCardStage } from "../app/cardStage";
import { followDictationKey } from "../app/dictationKey";
import { callFirstMate } from "../app/shellCommands";
import { shownEntry } from "../app/stack";
import { useShellStore } from "../app/store";
import { card, DECIDE } from "../app/storeTestKit";
import { readCallLevels } from "../voice/callLevels";
import {
  type CallProblem,
  endCall,
  followSharedCall,
  startCall,
  toggleMute,
  useCallStore,
} from "./callController";
import {
  clearCallStage,
  openMicrophone,
  reaches,
  type StageContext,
  settled,
  stage,
  stubCallStage,
} from "./callTestKit";

// The approved look's rules for Mute and for a call that ends by itself
// (docs/live-voice.md, "Mute" and "A call that ends by itself").

const defaultShell = useShellStore.getState();
let unfollow = () => {};

beforeEach(() => {
  stubCallStage();
  clearCallStage();
  useShellStore.setState({ callsShown: true });
  unfollow = followDictationKey();
});
afterEach(async () => {
  endCall();
  await settled();
  unfollow();
  useCallStore.setState({ problem: null });
  useShellStore.setState(defaultShell, true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function onACall(call: () => unknown = startCall): Promise<void> {
  void call();
  await settled();
  stage.computer.take();
  stage.computer.answer();
  await settled();
  openMicrophone();
  await settled();
  expect(useCallStore.getState().state).toBe("live");
}

const call = () => {
  const { muted, heldOpen } = useCallStore.getState();
  return { muted, heldOpen };
};

// The approved look gives the dictation key to the call, so a recording would have no key left to stop it.
it("starts no call while a recording runs", async () => {
  useShellStore.setState({ recording: true });
  callFirstMate();
  await settled();
  expect(useCallStore.getState().state).toBe("idle");
  useShellStore.setState({ recording: false });
  await onACall(callFirstMate);
});

describe("the dictation key on a call", () => {
  let now = 0;
  const key = (type: "keydown" | "keyup", code = "AltRight") =>
    window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }));

  beforeEach(() => {
    now = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    useShellStore.setState({ dictation: { enabled: true, key: "AltRight" } });
  });

  it("mutes and unmutes with a tap, and opens a muted microphone only while held", async () => {
    await onACall();
    key("keydown");
    key("keyup");
    expect(call()).toEqual({ muted: true, heldOpen: false });

    key("keydown");
    expect(call()).toEqual({ muted: true, heldOpen: true });
    now += 2_000;
    key("keyup");
    expect(call()).toEqual({ muted: true, heldOpen: false });

    key("keydown");
    key("keyup");
    expect(call()).toEqual({ muted: false, heldOpen: false });
  });

  it("closes a held microphone when another key makes the press a shortcut", async () => {
    await onACall();
    toggleMute();
    key("keydown");
    key("keydown", "MetaLeft");
    expect(call()).toEqual({ muted: true, heldOpen: false });
    key("keyup");
    expect(call()).toEqual({ muted: true, heldOpen: false });
  });

  it("starts no dictation when the call ends under a held key", async () => {
    const record = vi.fn();
    useShellStore.setState({ startRecording: record });
    await onACall();
    key("keydown");
    endCall();
    key("keydown");
    key("keyup");
    expect(record).not.toHaveBeenCalled();
  });
});

it("sends a second of silence after a mute, so the voice answers words said just before it, then nothing", async () => {
  await onACall();
  toggleMute();
  const frame = new Float32Array(CALL_AUDIO_IN_RATE / 10).fill(0.5);
  for (let i = 0; i < 30; i++) for (const listen of stage.heard) listen(frame);
  // 10 pieces of 100 ms, each 1,600 samples of two zero bytes.
  expect(stage.computer.spoken).toEqual(Array(10).fill(btoa("\0".repeat(3_200))));
});

// The captain's pick on the INF-15074 answer: a steady 30 Hz hum from call
// start to call end keeps USB speakers and adapters awake, so each reply
// keeps its first word. INF-15944 measured its level on a MacBook's built-in
// microphone: at -40 dB peak the echo canceller dropped the person's first
// words in the call's first seconds; at -60 dB the sentence stayed whole and
// the USB speakers stayed awake.
describe("the hum that keeps the sound device awake", () => {
  const speakers = (): StageContext | undefined =>
    stage.contexts.find((ctx) => ctx.sampleRate === CALL_AUDIO_OUT_RATE);
  const humOf = (ctx: StageContext) => ctx.nodes.filter((node) => node.kind === "oscillator");

  it("plays from the moment the call is live, before any reply, and stops when it ends", async () => {
    void startCall();
    await settled();
    stage.computer.take();
    stage.computer.answer();
    await settled();
    expect(speakers()).toBeUndefined();
    openMicrophone();
    await settled();
    expect(useCallStore.getState().state).toBe("live");

    const ctx = speakers();
    if (!ctx) throw new Error("the call opened no speakers when it went live");
    const hum = humOf(ctx);
    expect(hum).toHaveLength(1);
    expect(hum[0]).toMatchObject({ type: "sine", frequency: { value: 30 }, started: true });
    const level = hum[0]?.to[0];
    expect(level).toMatchObject({ kind: "gain", gain: { value: 10 ** (-60 / 20) } });
    expect(level && reaches(level, ctx.destination)).toBe(true);

    endCall();
    expect(ctx.closed).toBe(true);
  });

  it("keeps out of the voice's level, and plays once however many replies come", async () => {
    await onACall();
    const ctx = speakers();
    if (!ctx) throw new Error("the call opened no speakers when it went live");
    const meter = ctx.nodes.find((node) => node.kind === "analyser");
    if (!meter) throw new Error("the call's speakers have no level meter");
    const [hum] = humOf(ctx);
    if (!hum) throw new Error("the call plays no hum");
    expect(reaches(hum, meter)).toBe(false);
    expect(readCallLevels()).toMatchObject({ firstMate: 0, speaking: false });

    const reply = btoa("\x01\x00".repeat(2_400));
    stage.computer.push({ kind: "audio", callId: "call-1", pcm: reply });
    stage.computer.push({ kind: "audio", callId: "call-1", pcm: reply });
    const pieces = ctx.nodes.filter((node) => node.kind === "buffer");
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) expect(reaches(piece, meter)).toBe(true);
    expect(humOf(ctx)).toHaveLength(1);
    expect(stage.contexts.filter((one) => one.sampleRate === CALL_AUDIO_OUT_RATE)).toHaveLength(1);
  });
});

// The last is what a joined computer's window hears when its connection to
// the first mate's computer drops (INF-13680).
it.each<[CallEnd, CallProblem]>([
  ["provider-closed", "dropped"],
  ["failed", "dropped"],
  ["listener-gone", "dropped"],
])("says a call that ends by itself with %s was %s", async (reason, problem) => {
  await onACall();
  stage.computer.end("call-1", reason);
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem });
});

it("says why a call never came on, and nothing after the captain's own hang-up", async () => {
  void startCall();
  await settled();
  stage.computer.take();
  stage.computer.end("call-1", "unavailable");
  await settled();
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: "unavailable" });

  void startCall();
  await settled();
  stage.computer.take();
  stage.computer.end("call-2", "failed");
  await settled();
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: "not-started" });

  clearCallStage();
  await onACall();
  endCall();
  expect(useCallStore.getState().problem).toBeNull();
});

// The look's rule that Call with no model picked opens Settings, when the call's end arrives
// before the answer to its start.
it("says no model is picked when the call's end arrives before the answer to its start", async () => {
  const refused = startCall();
  await settled();
  stage.computer.take();
  stage.computer.end("call-1", "no-model");
  expect(await refused).toBe("no-model");
  expect(useCallStore.getState()).toMatchObject({ state: "idle", problem: null });
});

// INF-15533's approved plan, part voice-card-moves: the voice says what moved, so its answer to
// putting the card in front aside names the card in front once the home has saved it aside.
it("answers a put-aside with the card in front once the home saved it aside, however long that takes", async () => {
  vi.stubGlobal("document", {
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => setTimeout(next, 16));
  const first = card({
    id: "card-a",
    title: "Pick the launch day",
    status: "ready",
    actions: DECIDE,
  });
  const second = card({
    id: "card-b",
    title: "Name the release",
    status: "ready",
    actions: DECIDE,
  });
  useShellStore.setState({
    cards: [first, second],
    cardIndex: 0,
    readyCardId: "card-a",
    view: "home",
  });
  const SAVED_AFTER_MS = 300;
  const giveBack = lendCardStage(() => ({
    shownId: shownEntry(useShellStore.getState())?.id ?? "",
    visibleId: shownEntry(useShellStore.getState())?.id,
    page: () => {},
    showNew: () => {},
    close: () => {},
    maximized: false,
    toggleSize: () => {},
    // The minus's request: the window reads the card aside only once the home saved it.
    minimize: () =>
      void setTimeout(
        () =>
          useShellStore.setState({
            cards: [{ ...first, minimized: true }, second],
            readyCardId: "card-b",
          }),
        SAVED_AFTER_MS,
      ),
  }));
  try {
    await onACall();
    stage.computer.push({
      kind: "move",
      callId: "call-1",
      moveId: "move-1",
      move: "cards.minimize",
    });
    await vi.waitFor(() => expect(stage.computer.moved).toHaveLength(1), { timeout: 2_000 });
    expect(stage.computer.moved).toEqual([{ moveId: "move-1", ran: true, cardId: "card-b" }]);
  } finally {
    giveBack();
  }
});

// The same plan rule for bringing back every card put aside: with every card aside, the answer
// names the card that comes back to the front once the home saved it, never no card at all.
it("answers a bring-back with the card in front once the home brought the cards back", async () => {
  vi.stubGlobal("document", {
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => setTimeout(next, 16));
  const first = card({
    id: "card-a",
    title: "Pick the launch day",
    status: "ready",
    actions: DECIDE,
  });
  const second = card({
    id: "card-b",
    title: "Name the release",
    status: "ready",
    actions: DECIDE,
  });
  useShellStore.setState({
    cards: [
      { ...first, minimized: true },
      { ...second, minimized: true },
    ],
    cardIndex: 0,
    view: "home",
  });
  const SAVED_AFTER_MS = 300;
  // The minus's request on the home, which saves each card back a moment later.
  Object.assign(window.infinitary, {
    cards: {
      minimize: () => new Promise((saved) => setTimeout(() => saved({ ok: true }), SAVED_AFTER_MS)),
      list: async () => [first, second],
    },
  });
  await onACall();
  stage.computer.push({
    kind: "move",
    callId: "call-1",
    moveId: "move-1",
    move: "cards.minimize-all",
  });
  await vi.waitFor(() => expect(stage.computer.moved).toHaveLength(1), { timeout: 2_000 });
  expect(stage.computer.moved).toEqual([{ moveId: "move-1", ran: true, cardId: "card-a" }]);
});

// INF-15591's review finding overlay-voice-moves-target, on INF-15533's ask "Put aside this current
// card and show me the next one": a move acts on the card the person sees. While the overlay names
// its card to the window's call, the voice was told that card is in front, so the window passes
// the move on and leaves its own hidden cards alone; once the overlay lets go, its own cards move.
it("passes a voice move on while the overlay names its card, and runs it on its own cards after", async () => {
  vi.stubGlobal("document", {
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => setTimeout(next, 16));
  const first = card({
    id: "card-a",
    title: "Pick the launch day",
    status: "ready",
    actions: DECIDE,
  });
  const second = card({
    id: "card-b",
    title: "Name the release",
    status: "ready",
    actions: DECIDE,
  });
  useShellStore.setState({
    cards: [first, second],
    cardIndex: 0,
    readyCardId: "card-a",
    view: "home",
  });
  const putAside: string[] = [];
  const giveBack = lendCardStage(() => ({
    shownId: shownEntry(useShellStore.getState())?.id ?? "",
    visibleId: shownEntry(useShellStore.getState())?.id,
    page: () => {},
    showNew: () => {},
    close: () => {},
    maximized: false,
    toggleSize: () => {},
    minimize: () => {
      putAside.push(shownEntry(useShellStore.getState())?.id ?? "");
      useShellStore.setState({
        cards: [{ ...first, minimized: true }, second],
        readyCardId: "card-b",
      });
    },
  }));
  const unfollowShared = followSharedCall();
  try {
    await onACall();
    stage.computer.pass({ kind: "card", cardId: "overlay-card" });
    const minimize = {
      kind: "move",
      callId: "call-1",
      moveId: "move-1",
      move: "cards.minimize",
    } as const;
    stage.computer.push(minimize);
    await vi.waitFor(() => expect(stage.computer.passed).toEqual([minimize]), { timeout: 2_000 });
    // The overlay answers this move; the window neither runs nor answers it.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(putAside).toEqual([]);
    expect(stage.computer.moved).toEqual([]);

    stage.computer.pass({ kind: "card-back" });
    stage.computer.push({ ...minimize, moveId: "move-2" });
    await vi.waitFor(() => expect(stage.computer.moved).toHaveLength(1), { timeout: 2_000 });
    expect(putAside).toEqual(["card-a"]);
    expect(stage.computer.moved).toEqual([{ moveId: "move-2", ran: true, cardId: "card-b" }]);
    expect(stage.computer.passed).toEqual([minimize]);
  } finally {
    unfollowShared();
    giveBack();
  }
});

// INF-15546's approved part voice-held-presses, and INF-15618's handoff for the overlay: "Send both
// to the page naming its card, as voice moves do."
it("tells the other pages the button the voice got ready, and that its light went out", async () => {
  await onACall();
  const told = () => stage.computer.shared.at(-1)?.armed;
  expect(told()).toBeNull();
  stage.computer.push({ kind: "armed", callId: "call-1", cardId: "card-a", actionId: "go" });
  expect(told()).toEqual({ cardId: "card-a", actionId: "go" });
  stage.computer.push({ kind: "armed", callId: "call-1", cardId: null });
  expect(told()).toBeNull();
});

it("passes a hand-off and a view switch on while the overlay names its card, and opens the hand-off itself after", async () => {
  const opened: unknown[] = [];
  useShellStore.setState({ openBrowserView: (...asked) => void opened.push(asked) });
  const unfollowShared = followSharedCall();
  try {
    await onACall();
    stage.computer.pass({ kind: "card", cardId: "overlay-card" });
    const handOff = {
      kind: "browser",
      callId: "call-1",
      browser: { taskId: "task-1", cardId: "overlay-card", session: "browser-1", generation: 2 },
    } as const;
    const view = {
      kind: "move",
      callId: "call-1",
      moveId: "move-1",
      move: "cards.view",
      value: "list",
    } as const;
    stage.computer.push(handOff);
    stage.computer.push(view);
    await settled();
    expect(stage.computer.passed).toEqual([handOff, view]);
    expect(opened).toEqual([]);

    stage.computer.pass({ kind: "card-back" });
    stage.computer.push(handOff);
    await settled();
    expect(stage.computer.passed).toHaveLength(2);
    expect(opened).toEqual([
      ["task-1", { cardId: "overlay-card", session: "browser-1", generation: 2 }],
    ]);
  } finally {
    unfollowShared();
  }
});
