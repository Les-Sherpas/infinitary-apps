import { type CallAsk, callAskSchema, type SharedCall } from "@shared/callShare";
import type { CallEnd, CallLive, CallMoved, CallStarted } from "@shared/liveVoice";
import { vi } from "vitest";

/**
 * A call's two outside ends for the window's tests: the first mate's
 * computer, which takes a call, answers it and ends it when a test says so,
 * and a microphone that opens when a test says so. The controller and the
 * capture between them are the real ones.
 */

type Asked<T> = { resolve: (value: T) => void; reject: (reason: Error) => void };

/** The first mate's computer: one call at a time, as `Calls` keeps it (src/core/call/calls.ts). */
export class CallComputer {
  listeners = new Set<(live: CallLive) => void>();
  /** Calls asked for that have not reached it yet. */
  asked: Asked<CallStarted>[] = [];
  call: { id: string; opening: Asked<CallStarted> | null } | null = null;
  calls = 0;
  spoken: string[] = [];
  /** What the window answered each voice move, in order. */
  moved: ({ moveId: string } & CallMoved)[] = [];
  /** What the window asked the main process to pass on to another page, in order. */
  passed: CallAsk[] = [];
  /** How the window told the other pages its call stands, in order. */
  shared: (SharedCall | null)[] = [];
  /** The window's ears for what the main process passes to it from other pages. */
  askedListeners = new Set<(ask: CallAsk) => void>();

  /** The main process passes `ask` to the window, as `inf:call:asked` does. */
  pass(ask: CallAsk) {
    for (const listener of [...this.askedListeners]) listener(ask);
  }

  push(live: CallLive) {
    for (const listener of [...this.listeners]) listener(live);
  }
  start(): Promise<CallStarted> {
    return new Promise((resolve, reject) => this.asked.push({ resolve, reject }));
  }
  take() {
    const asked = this.asked.shift();
    if (!asked) return;
    if (this.call) return asked.resolve({ started: false, reason: "busy" });
    const id = `call-${++this.calls}`;
    this.call = { id, opening: asked };
    this.push({ kind: "state", callId: id, state: "connecting" });
  }
  answer() {
    const call = this.call;
    if (!call?.opening) return;
    call.opening.resolve({ started: true, callId: call.id });
    call.opening = null;
    this.push({ kind: "state", callId: call.id, state: "live" });
  }
  end(id: string, ended: CallEnd) {
    const call = this.call;
    if (call?.id !== id) return;
    this.call = null;
    this.push({ kind: "state", callId: id, state: "ended", ended });
    call.opening?.resolve({ started: false, reason: ended });
  }
}

/** A node of the window's audio graph, as far as the tests read it. */
export type StageNode = {
  kind: "analyser" | "buffer" | "destination" | "gain" | "oscillator" | "other";
  to: StageNode[];
  gain: { value: number };
  frequency: { value: number };
  type: string;
  started: boolean;
};

/** An audio context the window opened, and what it was opened with. */
export type StageContext = {
  sampleRate: number | undefined;
  destination: StageNode;
  nodes: StageNode[];
  closed: boolean;
};

export type CallStage = {
  computer: CallComputer;
  /** Microphones asked for and not open yet. */
  waiting: Asked<MediaStream>[];
  tracks: { live: boolean }[];
  /** Each open capture's ear. */
  heard: ((frame: Float32Array) => void)[];
  contexts: StageContext[];
};

const empty = (): CallStage => ({
  computer: new CallComputer(),
  waiting: [],
  tracks: [],
  heard: [],
  contexts: [],
});

/** Whether sound from `from` reaches `to` through the graph's connections. */
export function reaches(from: StageNode, to: StageNode): boolean {
  return from === to || from.to.some((next) => reaches(next, to));
}

/** The call the window talks to now. Read it through this object: `clearCallStage` empties it. */
export const stage: CallStage = empty();

export function clearCallStage(): void {
  Object.assign(stage, empty());
}

export function openMicrophone(): void {
  const track = { live: true };
  stage.tracks.push(track);
  const stop = () => {
    track.live = false;
  };
  stage.waiting.shift()?.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
}

/** Stands the stage in for the window's voice API, its microphone and its audio graph. */
export function stubCallStage(): void {
  class Node implements StageNode {
    to: StageNode[] = [];
    gain = { value: 1 };
    frequency = { value: 0 };
    type = "";
    started = false;
    fftSize = 0;
    buffer: unknown = null;
    onended: (() => void) | null = null;
    port = {
      set onmessage(listen: (event: { data: Float32Array }) => void) {
        stage.heard.push((data) => listen({ data }));
      },
    };
    constructor(readonly kind: StageNode["kind"] = "other") {}
    connect(next: StageNode) {
      this.to.push(next);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.started = false;
    }
    getFloatTimeDomainData() {}
  }
  class Context implements StageContext {
    sampleRate: number | undefined;
    currentTime = 0;
    closed = false;
    nodes: StageNode[] = [];
    destination = new Node("destination");
    audioWorklet = { addModule: async () => {} };
    constructor(options: AudioContextOptions = {}) {
      this.sampleRate = options.sampleRate;
      stage.contexts.push(this);
    }
    private made(kind: StageNode["kind"]) {
      const node = new Node(kind);
      this.nodes.push(node);
      return node;
    }
    createMediaStreamSource = () => this.made("other");
    createGain = () => this.made("gain");
    createAnalyser = () => this.made("analyser");
    createOscillator = () => this.made("oscillator");
    createBufferSource = () => this.made("buffer");
    createBuffer = (_channels: number, length: number, rate: number) => ({
      duration: length / rate,
      copyToChannel() {},
    });
    resume = async () => {};
    close = async () => {
      this.closed = true;
    };
  }
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("AudioWorkletNode", Node);
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () =>
        new Promise<MediaStream>((resolve, reject) => stage.waiting.push({ resolve, reject })),
    },
  });
  const page = Object.assign(new EventTarget(), {
    infinitary: {
      keyboard: { onTaken: () => () => {} },
      voice: {
        onCall: (listener: (live: CallLive) => void) => {
          const { listeners } = stage.computer;
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        callStart: () => stage.computer.start(),
        callAudio: async (_id: string, pcm: string) => void stage.computer.spoken.push(pcm),
        callCard: async () => {},
        callEnd: async (id: string) => stage.computer.end(id, "hung-up"),
        callMoved: async (_id: string, moveId: string, moved: CallMoved) =>
          void stage.computer.moved.push({ moveId, ...moved }),
        shareCall: async (call: SharedCall | null) => {
          stage.computer.shared.push(call);
          return { ok: true as const };
        },
        sharedCall: async () => null,
        onSharedCall: () => () => {},
        askCall: async (ask: CallAsk) => {
          // The main process refuses an ask its schema does not hold.
          stage.computer.passed.push(callAskSchema.parse(ask));
          return { ok: true as const };
        },
        onCallAsked: (listener: (ask: CallAsk) => void) => {
          const { askedListeners } = stage.computer;
          askedListeners.add(listener);
          return () => askedListeners.delete(listener);
        },
        micAccess: async () => "granted",
      },
    },
  });
  vi.stubGlobal("window", page);
}

export const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
