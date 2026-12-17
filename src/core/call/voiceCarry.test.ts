import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type WebSocket, WebSocketServer } from "ws";
import type { NovaEvent } from "../pi/bedrockVoice";
import { CALL_SETUP, MARKING_INSTRUCTIONS } from "../prompts/liveVoiceCall";
import { openGptLiveVoice } from "./gptLiveVoice";
import { openNovaVoice } from "./novaVoice";
import {
  type Carry,
  GROK_REALTIME,
  OPENAI_REALTIME,
  openGeminiVoice,
  openRealtimeVoice,
  openSocket,
  type VoiceEvents,
  type VoiceSession,
  XAI_REALTIME,
} from "./voiceSession";
import { VoiceStandIn } from "./voiceStandIn";

/**
 * The captain's ask, for every voice: a quiet call's session closes and a
 * new one opens on speech, carrying the conversation "by what each provider
 * supports, checked in its docs" (INF-14717's plan, widened to all voices):
 * xAI's conversation id, Gemini's resumption handle, GPT-Live's earlier text,
 * and the conversation told again where the provider keeps nothing. Each
 * adapter runs against a stand-in, so this shows what the app sends, never
 * what a real voice does with it.
 */

const CARRY: Carry = {
  said: [
    { role: "USER", text: "What is waiting on me?" },
    { role: "ASSISTANT", text: "Two cards wait on you." },
  ],
  card: 'Title: "Merge the fix". Choices: Merge.',
};

let session: VoiceSession | undefined;
let standIn: VoiceStandIn;
let url: string;
let handles: string[];
let endings: number;
let taken: number;

const events = (): VoiceEvents => ({
  audio: () => {},
  cut: () => {},
  heard: () => {},
  said: () => {},
  work: () => {},
  usage: () => {},
  closed: () => {},
  resumable: (handle) => handles.push(handle),
  ending: () => {
    endings += 1;
  },
  taken: () => {
    taken += 1;
  },
});

beforeEach(async () => {
  standIn = new VoiceStandIn();
  url = await standIn.start();
  handles = [];
  endings = 0;
  taken = 0;
});

afterEach(async () => {
  session?.close();
  session = undefined;
  await standIn.stop();
});

const updates = () =>
  standIn.received
    .filter((message) => message.type === "session.update")
    .map((message) => message.session as Record<string, unknown>);

describe("Grok Voice at xAI", () => {
  it("opts in to resumption and passes on the conversation id xAI names", async () => {
    standIn.conversationId = "conv_001";
    session = await openRealtimeVoice({
      socket: openSocket(url, {}),
      dialect: XAI_REALTIME,
      setup: CALL_SETUP,
      events: events(),
    });
    expect(handles).toEqual(["conv_001"]);
    expect(updates()[0]?.resumption).toEqual({ enabled: true });
  });

  // A move before the provider takes a turn sends the turn again (quietSession.ts).
  it("says when xAI took the captain's turn into the conversation", async () => {
    session = await openRealtimeVoice({
      socket: openSocket(url, {}),
      dialect: XAI_REALTIME,
      setup: CALL_SETUP,
      events: events(),
    });
    standIn.takesTurn();
    await vi.waitFor(() => expect(taken).toBe(1));
  });

  it("tells a resumed session only the card, since xAI replays the conversation", async () => {
    session = await openRealtimeVoice({
      socket: openSocket(url, {}),
      dialect: XAI_REALTIME,
      setup: CALL_SETUP,
      events: events(),
      carry: { ...CARRY, resume: "conv_001" },
    });
    const instructions = String(updates()[0]?.instructions);
    expect(instructions).toContain("Merge the fix");
    expect(instructions).not.toContain("What is waiting on me?");
  });

  it("tells the conversation in the instructions once xAI has dropped it", async () => {
    session = await openRealtimeVoice({
      socket: openSocket(url, {}),
      dialect: XAI_REALTIME,
      setup: CALL_SETUP,
      events: events(),
      carry: CARRY,
    });
    const instructions = String(updates()[0]?.instructions);
    expect(instructions).toContain("Captain: What is waiting on me?\nYou: Two cards wait on you.");
    expect(instructions).toContain("Merge the fix");
    // A later card keeps the conversation beside it.
    session.setCard('Title: "Release notes".');
    await vi.waitFor(() => expect(updates()).toHaveLength(2));
    expect(String(updates()[1]?.instructions)).toContain("Captain: What is waiting on me?");
  });
});

describe("Grok Voice through OpenRouter", () => {
  it("sends no resumption, which OpenRouter does not pass on, and tells the conversation", async () => {
    session = await openRealtimeVoice({
      socket: openSocket(url, {}),
      dialect: GROK_REALTIME,
      setup: CALL_SETUP,
      events: events(),
      carry: CARRY,
    });
    expect(updates()[0]?.resumption).toBeUndefined();
    expect(String(updates()[0]?.instructions)).toContain("You: Two cards wait on you.");
  });
});

describe("GPT-Realtime", () => {
  it("tells the conversation as items, the person's as input and the voice's as output", async () => {
    session = await openRealtimeVoice({
      socket: openSocket(url, {}),
      dialect: OPENAI_REALTIME,
      setup: CALL_SETUP,
      events: events(),
      carry: CARRY,
    });
    await vi.waitFor(() =>
      expect(standIn.received.filter((m) => m.type === "conversation.item.create")).toHaveLength(2),
    );
    expect(
      standIn.received
        .filter((message) => message.type === "conversation.item.create")
        .map((message) => message.item),
    ).toEqual([
      {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "What is waiting on me?" }],
      },
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "Two cards wait on you." }],
      },
    ]);
  });

  it("tells a result an earlier session asked for in words, and asks for a reply", async () => {
    const work: string[] = [];
    let spoke = 0;
    session = await openRealtimeVoice({
      socket: openSocket(url, {}),
      dialect: OPENAI_REALTIME,
      setup: CALL_SETUP,
      events: {
        ...events(),
        audio: () => {
          spoke += 1;
        },
        work: (call) => work.push(call.request),
      },
    });
    session.tellEarlier("start the fix", "I started the fix.", true);
    await vi.waitFor(() =>
      expect(standIn.received.some((message) => message.type === "response.create")).toBe(true),
    );
    const told = standIn.received.find((message) => message.type === "conversation.item.create")
      ?.item as { role: string; content: { text: string }[] };
    expect(told.role).toBe("user");
    expect(told.content[0]?.text).toContain('"start the fix"');
    expect(told.content[0]?.text).toContain("I started the fix.");
    // The stand-in a journey calls says the result, as a voice does, and starts no work with it.
    await vi.waitFor(() => expect(spoke).toBeGreaterThan(0));
    expect(work).toEqual([]);
  });
});

describe("GPT-Live", () => {
  it("opens with the conversation as earlier text, ending on the voice's words, and the card in its instructions", async () => {
    session = await openGptLiveVoice({
      socket: openSocket(`${standIn.openAi}/live/sessions`, {}),
      model: "gpt-live-1.1",
      setup: CALL_SETUP,
      events: events(),
      carry: { ...CARRY, said: [...CARRY.said, { role: "USER", text: "And the third?" }] },
    });
    const start = standIn.received.find((message) => message.type === "session.start")?.session as {
      instructions: string;
      input: unknown[];
    };
    expect(start.instructions.startsWith(MARKING_INSTRUCTIONS)).toBe(true);
    expect(start.instructions).toContain("Merge the fix");
    expect(start.input).toEqual([
      {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "What is waiting on me?" }],
      },
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "Two cards wait on you." }],
      },
    ]);
  });

  it("names the request it catches itself apart from one the call's earlier session caught", async () => {
    // The call's bridge drops a request whose id it already holds (calls.ts),
    // and a quiet call opens one GPT-Live session after another.
    const asked: { id: string; request: string }[] = [];
    for (const request of ["How many tasks are open?", "What is the newest card?"]) {
      let heard = "";
      const opened = await openGptLiveVoice({
        socket: openSocket(`${standIn.openAi}/live/sessions`, {}),
        model: "gpt-live-1.1",
        setup: CALL_SETUP,
        events: {
          ...events(),
          heard: (text) => {
            heard += text;
          },
          work: (call) => asked.push(call),
        },
      });
      session = opened;
      const start = asked.length;
      standIn.askForWork("Start a fix for this one.");
      await vi.waitFor(() => expect(asked).toHaveLength(start + 1), { timeout: 4_000 });
      standIn.captainSays(request);
      await vi.waitFor(() => expect(heard).toContain(request.slice(0, 8)), { timeout: 4_000 });
      opened.sendResult(asked[start]?.id ?? "", "The fix is under way.", true);
      await vi.waitFor(() => expect(asked).toHaveLength(start + 2), { timeout: 6_000 });
      opened.close();
    }
    const caught = asked.filter((call) => call.request !== "Start a fix for this one.");
    expect(caught.map((call) => call.request)).toEqual([
      "How many tasks are open?",
      "What is the newest card?",
    ]);
    expect(caught[0]?.id).not.toBe(caught[1]?.id);
  }, 20_000);
});

describe("Gemini Live", () => {
  let server: WebSocketServer;
  let setups: Record<string, unknown>[];
  let client: WebSocket | undefined;
  let gemini: string;

  beforeEach(async () => {
    setups = [];
    server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    server.on("connection", (socket) => {
      client = socket;
      socket.on("message", (data) => {
        const message = JSON.parse(data.toString()) as { setup?: Record<string, unknown> };
        if (!message.setup) return;
        setups.push(message.setup);
        socket.send(JSON.stringify({ setupComplete: {} }));
      });
    });
    gemini = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/live`;
  });

  afterEach(async () => {
    for (const one of server.clients) one.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const open = (carry?: Carry) =>
    openGeminiVoice({
      url: gemini,
      model: "gemini-live",
      token: "one-session-token",
      setup: CALL_SETUP,
      events: events(),
      ...(carry ? { carry } : {}),
    });

  it("asks for handles, passes each resumable one on, and says when Google will end the session", async () => {
    session = await open();
    expect(setups[0]?.sessionResumption).toEqual({});
    client?.send(
      JSON.stringify({ sessionResumptionUpdate: { newHandle: "h-1", resumable: false } }),
    );
    client?.send(
      JSON.stringify({ sessionResumptionUpdate: { newHandle: "h-2", resumable: true } }),
    );
    client?.send(JSON.stringify({ goAway: { timeLeft: "50s" } }));
    await vi.waitFor(() => expect(endings).toBe(1));
    expect(handles).toEqual(["h-2"]);
  });

  it("resumes from a handle with the card in front, telling nothing again", async () => {
    session = await open({ ...CARRY, resume: "h-2" });
    expect(setups[0]?.sessionResumption).toEqual({ handle: "h-2" });
    const instruction = JSON.stringify(setups[0]?.systemInstruction);
    expect(instruction).toContain("Merge the fix");
    expect(instruction).not.toContain("What is waiting on me?");
  });

  it("tells the conversation in the instructions without a handle", async () => {
    session = await open(CARRY);
    expect(JSON.stringify(setups[0]?.systemInstruction)).toContain(
      "Captain: What is waiting on me?\\nYou: Two cards wait on you.",
    );
  });
});

describe("Nova Sonic", () => {
  it("opens its stream with the conversation as earlier turns, after the instructions", async () => {
    const sent: NovaEvent[] = [];
    session = await openNovaVoice({
      setup: CALL_SETUP,
      events: events(),
      carry: CARRY,
      connect: async (events) => {
        void (async () => {
          for await (const event of events) sent.push(event);
        })();
        return (async function* () {})();
      },
    });
    const texts = () =>
      sent.flatMap((event) =>
        "textInput" in event ? [String((event.textInput as { content?: unknown }).content)] : [],
      );
    await vi.waitFor(() => expect(texts().length).toBeGreaterThanOrEqual(3));
    expect(texts()[0]).toContain("Merge the fix");
    expect(texts().slice(1)).toEqual(["What is waiting on me?", "Two cards wait on you."]);
  });
});
