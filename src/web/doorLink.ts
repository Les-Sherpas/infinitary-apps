import { browserFrameKeySchema } from "@shared/browserFrames";
import {
  BROWSER_CHALLENGE_PATH,
  BROWSER_UPGRADE_QUERY,
  type BrowserPageFacts,
  browserChallengeSchema,
  browserProofText,
} from "@shared/browsers";
import { ownChannel, SPELLINGS } from "@shared/codeNames";
import {
  CONNECTION_CLOSE,
  CONNECTION_MAX_FRAME_BYTES,
  CONNECTION_PATH,
  type ConnectionCursor,
  invokeArgs,
} from "@shared/connection";
import { VIEW_FLOOR } from "@shared/protocolVersion";
import { VIEW_PUSHES } from "@shared/viewPushes";
import { type KeptKey, signed } from "./browserKey";

/**
 * The browser's one connection to the first mate (docs/browser-door.md, "The
 * connection"): the view contract a phone speaks, over the WebSocket the
 * browser door admitted by this browser's key. It proves the key afresh on
 * every dial, says its hello, and then carries the window's requests and the
 * first mate's pushes, catching up from its place after a drop.
 */

/** Where the link stands, as the window's view of this computer says it (`ThisMac`'s `contact`). */
export type DoorContact = "reaching" | "in-reach" | "lost";

/** Why the link ends for good: the first mate removed this browser, or no longer holds it at all. */
export type DoorEnding = "removed" | "not-paired";

export type DoorLinkOptions = {
  facts: BrowserPageFacts;
  key: KeptKey;
  /** Each push and live frame the window reads, by its own spelling. */
  onPush: (channel: string, payload: unknown) => void;
  onContact: (contact: DoorContact, welcome: DoorWelcome | null) => void;
  onEnding: (ending: DoorEnding) => void;
  /** This computer refused it control for now: it stays paired and dials again later. */
  onControlOff: () => void;
  /** Ms before each dial after a drop: the first at once, then longer up to the last. */
  backoff?: readonly number[];
};

/** What the last welcome said that the window shows. */
export type DoorWelcome = {
  name: string | null;
  access: "full" | "read";
  changes: readonly string[];
  catchUp: "replay" | "reload";
  /** The key this browser's frame paths carry (docs/browser-door.md, "Frames"), or null where the home serves none. */
  frameKey: string | null;
};

/** The live frames a window draws, outside the numbered pushes, as a desktop view broadcasts them. */
const LIVE_SHOWN = new Set(["inf:event", "inf:computers:resources", "inf:cards:draft"]);

const BACKOFF = [0, 1_000, 2_000, 5_000, 10_000, 30_000] as const;

type Waiting = { resolve: (value: unknown) => void; reject: (error: Error) => void };

/** One frame's parts joined back, as `FramePartsReader` does on a computer (src/core/connection/frameParts.ts). */
class PartsReader {
  private owed = 0;
  private have = 0;
  private parts: string[] = [];
  private readonly encoder = new TextEncoder();

  read(text: string): string | undefined {
    if (this.owed === 0) {
      if (text.length <= 64 && text.startsWith('{"t":"parts"')) {
        const said = JSON.parse(text) as { bytes?: unknown };
        if (
          typeof said.bytes !== "number" ||
          !Number.isInteger(said.bytes) ||
          said.bytes < 1 ||
          said.bytes > CONNECTION_MAX_FRAME_BYTES
        )
          throw new Error("A frame's parts named no length.");
        this.owed = said.bytes;
        return undefined;
      }
      return text;
    }
    this.parts.push(text);
    this.have += this.encoder.encode(text).length;
    if (this.have < this.owed) return undefined;
    const over = this.have > this.owed;
    const frame = this.parts.join("");
    this.owed = 0;
    this.have = 0;
    this.parts = [];
    if (over) throw new Error("A frame's parts ran past the length their header named.");
    return frame;
  }
}

export class DoorLink {
  private socket: WebSocket | null = null;
  private welcomed = false;
  private cursor: ConnectionCursor | null = null;
  private nextId = 1;
  private readonly waiting = new Map<number, Waiting>();
  /** Requests asked before the welcome, sent once it comes. */
  private queued: Array<() => void> = [];
  private tries = 0;
  private ended = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: DoorLinkOptions) {}

  start(): void {
    void this.dial();
  }

  /** A core request, sent to the first mate once welcomed. */
  invoke(channel: string, args: unknown[]): Promise<unknown> {
    if (this.ended) return Promise.reject(new Error("This browser is no longer paired."));
    return new Promise((resolve, reject) => {
      const send = () => {
        const id = this.nextId++;
        this.waiting.set(id, { resolve, reject });
        this.socket?.send(JSON.stringify({ t: "invoke", id, channel, args: invokeArgs(args) }));
      };
      if (this.welcomed && this.socket?.readyState === WebSocket.OPEN) send();
      else this.queued.push(send);
    });
  }

  /** Asks the first mate to take this browser off its list (Settings → Controlling → Leave). */
  leave(): void {
    if (this.welcomed) this.socket?.send(JSON.stringify({ t: "leave" }));
  }

  private async dial(): Promise<void> {
    if (this.ended) return;
    this.options.onContact("reaching", null);
    const { facts, key } = this.options;
    let nonce: string;
    try {
      const named = new URLSearchParams({ [BROWSER_UPGRADE_QUERY.browser]: key.browserId });
      const answer = await fetch(`${BROWSER_CHALLENGE_PATH}?${named}`, {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
      });
      if (answer.status === 404) return this.end("not-paired");
      nonce = browserChallengeSchema.parse(await answer.json()).nonce;
    } catch {
      return this.again();
    }
    const proof = await signed(key.keys, browserProofText(facts.origin, nonce));
    const query = new URLSearchParams({
      [BROWSER_UPGRADE_QUERY.browser]: key.browserId,
      [BROWSER_UPGRADE_QUERY.nonce]: nonce,
      [BROWSER_UPGRADE_QUERY.proof]: proof,
    });
    const socket = new WebSocket(
      `${facts.origin.replace(/^http/, "ws")}${CONNECTION_PATH}?${query}`,
    );
    this.socket = socket;
    const parts = new PartsReader();
    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          t: "hello",
          protocolVersion: facts.protocolVersion,
          appVersion: facts.appVersion,
          as: "view",
          viewFloor: VIEW_FLOOR,
          ...(this.cursor ? { cursor: this.cursor } : {}),
          spellings: [...SPELLINGS],
          ...(facts.changes ? { changes: facts.changes } : {}),
          ...(facts.laterChanges ? { laterChanges: facts.laterChanges } : {}),
        }),
      );
    };
    socket.onmessage = (message) => {
      if (typeof message.data !== "string") return;
      let text: string | undefined;
      try {
        text = parts.read(message.data);
      } catch {
        socket.close();
        return;
      }
      if (text !== undefined) this.heard(text);
    };
    socket.onclose = (closed) => {
      if (this.socket !== socket) return;
      this.socket = null;
      const was = this.welcomed;
      this.welcomed = false;
      for (const waiting of this.waiting.values())
        waiting.reject(new Error("The connection to the first mate's computer went mid-request."));
      this.waiting.clear();
      if (closed.code === CONNECTION_CLOSE.unpaired) return this.end("removed");
      if (closed.code === CONNECTION_CLOSE.controlOff) {
        // Still paired, with its key: this computer has not let it control the
        // first mate yet, so it asks again only at the slowest wait.
        this.options.onControlOff();
        this.tries = (this.options.backoff ?? BACKOFF).length - 1;
        return this.again();
      }
      if (was) this.tries = 0;
      this.again();
    };
  }

  private again(): void {
    if (this.ended) return;
    this.options.onContact(this.tries === 0 ? "reaching" : "lost", null);
    const backoff = this.options.backoff ?? BACKOFF;
    const wait = backoff[Math.min(this.tries, backoff.length - 1)] ?? 0;
    this.tries++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.dial(), wait);
  }

  private end(ending: DoorEnding): void {
    this.ended = true;
    clearTimeout(this.timer);
    for (const waiting of this.waiting.values())
      waiting.reject(new Error("This browser is no longer paired."));
    this.waiting.clear();
    this.queued = [];
    this.options.onEnding(ending);
  }

  private heard(text: string): void {
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    switch (frame.t) {
      case "welcome": {
        this.welcomed = true;
        this.cursor = { epoch: String(frame.epoch), seq: Number(frame.seq) };
        const changes = [
          ...((frame.changes as string[] | undefined) ?? []),
          ...((frame.laterChanges as string[] | undefined) ?? []),
        ];
        this.options.onContact("in-reach", {
          name: typeof frame.name === "string" ? frame.name : null,
          access: frame.access === "full" ? "full" : "read",
          changes,
          catchUp: frame.catchUp === "replay" ? "replay" : "reload",
          frameKey: browserFrameKeySchema.safeParse(frame.frameKey).data ?? null,
        });
        const queued = this.queued;
        this.queued = [];
        for (const send of queued) send();
        return;
      }
      case "push": {
        if (this.cursor && typeof frame.seq === "number")
          this.cursor = { ...this.cursor, seq: frame.seq };
        const channel = ownChannel(String(frame.channel));
        if (VIEW_PUSHES.has(channel as never)) this.options.onPush(channel, frame.payload);
        return;
      }
      case "live": {
        const channel = ownChannel(String(frame.channel));
        if (LIVE_SHOWN.has(channel)) this.options.onPush(channel, frame.payload);
        return;
      }
      case "result": {
        const id = Number(frame.id);
        const waiting = this.waiting.get(id);
        if (!waiting) return;
        this.waiting.delete(id);
        if (frame.ok === true) waiting.resolve(frame.value);
        else waiting.reject(new Error(String(frame.error ?? "The first mate refused it.")));
        return;
      }
      // The last frame of a removed browser: the page closes and dials no more.
      case "unpaired":
        this.socket?.close();
        this.end("removed");
        return;
      case "control-off":
        return;
      default:
        return;
    }
  }
}
