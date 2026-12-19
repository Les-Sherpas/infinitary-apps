import { type Card, type CardAction, cardSchema, type ShellEffect } from "@shared/cards";
import { type CallLive, GROK_VOICE_MODEL, LIVE_VOICE_APPROVAL_VERSION } from "@shared/liveVoice";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { throughNow } from "../askedFromTheCommand";
import {
  CARD_ACT_REFUSALS,
  cardActRefusedResult,
  cardArmedResult,
  cardPressedResult,
} from "../prompts/liveVoiceCall";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";
import { Calls } from "./calls";
import { LiveVoiceModels } from "./liveVoiceModels";
import type { VoiceCardHost } from "./voiceCardActs";
import { VoiceStandIn } from "./voiceStandIn";

/**
 * INF-15546, part voice-held-presses of INF-15533's approved plan, with the
 * captain's held-only answer on it: a call's voice presses a button held for
 * the captain's click in two steps. Its first press only arms the button,
 * which the window holding the call lights; the press runs only when the
 * voice confirms it after reading it back and hearing the captain's next
 * words, on the same card, version and button. Each test runs the real call
 * service and Grok Voice adapter against a stand-in for xAI's realtime
 * address; the card's own choice is a recording host, since what the core
 * does with a voice press is in voiceCardPress.test.ts and cardActions'
 * voice gates in cardActions.voice.test.ts.
 */

const FOOTER_ACTIONS: CardAction[] = [
  { id: "wait", label: "Not now", default: true },
  { id: "monday", label: "Ask me Monday", until: { kind: "date", at: Date.UTC(2027, 0, 4, 17) } },
  { id: "merge", label: "Merge", effect: { kind: "merge", after: "close" } },
  { id: "settings", label: "Open Settings", effect: { kind: "open", target: "settings" } },
  {
    id: "browser",
    label: "Open browser and sign in",
    effect: { kind: "open", target: "browser" },
  },
];

/** The task's browser view the core hands back for the hand-off's press. */
const BROWSER = {
  taskId: "task-footer",
  session: "browser-1",
  generation: 1,
  cardId: "card-footer",
};

const footerAt = (offerId: string): Card =>
  cardSchema.parse({
    id: "card-footer",
    taskId: "task-footer",
    title: "Merge the footer fix?",
    body: "<p>The footer no longer overlaps the last card on small windows.</p>",
    author: "crewmate",
    meta: "Fix the footer overlap",
    priority: 1,
    status: "ready",
    createdAt: 1000,
    offerId,
    lifecycleId: "life-footer",
    actions: FOOTER_ACTIONS,
  });

const RELEASE = cardSchema.parse({
  id: "card-release",
  title: "Pick the release day",
  body: "<p>The release is ready.</p>",
  author: "firstmate",
  meta: "Release",
  priority: 1,
  status: "ready",
  createdAt: 2000,
  offerId: "offer-release-1",
  lifecycleId: "life-release",
  actions: [{ id: "ship", label: "Ship it", default: true }],
});

const V1 = "offer-footer-1/life-footer";

let standIn: VoiceStandIn;
let calls: Calls;
let heard: CallLive[];
let cards: Map<string, Card>;
let pressed: { cardId: string; actionId: string; through?: string; input?: string }[];

const listener = (held: boolean) => ({
  hear: (live: CallLive) => heard.push(live),
  onGone: () => {},
  moves: true,
  ...(held ? { held: true } : {}),
});

beforeEach(async () => {
  standIn = new VoiceStandIn();
  const url = await standIn.start();
  const settings = new SettingsStore(openInMemoryDatabase());
  settings.setLiveVoice({
    version: 1,
    pick: { source: "xai", model: GROK_VOICE_MODEL },
    approvals: { xai: LIVE_VOICE_APPROVAL_VERSION },
  });
  heard = [];
  pressed = [];
  cards = new Map([
    ["card-footer", footerAt("offer-footer-1")],
    [RELEASE.id, RELEASE],
  ]);
  const host: VoiceCardHost = {
    card: (id) => cards.get(id),
    draft: (cardId) => ({ cardId, revision: 0, answers: [], words: "", notes: [] }),
    changeDraft: () => ({ refused: "closed" }),
    holds: () => ({
      allowanceActions: [],
      validationDecision: false,
      stepCard: false,
      skippingReviews: [],
    }),
    press: (cardId, actionId, _answers, submission) => {
      pressed.push({
        cardId,
        actionId,
        ...(throughNow() ? { through: throughNow() } : {}),
        ...(submission.input ? { input: submission.input.kind } : {}),
      });
      const effect: ShellEffect = { kind: "open", target: "browser", browser: BROWSER };
      return actionId === "browser" ? { effect } : {};
    },
    pressNote: () => ({}),
    reply: () => ({}),
  };
  calls = new Calls({
    voices: new LiveVoiceModels({
      settings,
      keys: {
        has: () => false,
        available: () => true,
        set: async () => {},
        remove: async () => {},
        models: async () => ({ ok: false, why: "no-key" }),
        token: async () => ({ ok: false, why: "no-key" }),
      },
      grokAccounts: () => [{ id: "grok-personal", enabled: true, kind: "subscription_oauth" }],
      bindGrok: async () => ({
        isUsingOAuth: () => true,
        getAuth: async () => ({ auth: { apiKey: "grok-sign-in-token" } }),
      }),
      grokUrl: url,
      bedrock: {
        accounts: () => [],
        place: async () => undefined,
        connect: () => () => Promise.reject(new Error("no Bedrock account")),
      },
      openAi: { accounts: () => [], socket: () => Promise.reject(new Error("no OpenAI key")) },
      openRouter: { accounts: () => [], key: async () => undefined },
      geminiUrl: "http://127.0.0.1:9",
      recordUsage: () => {},
      testCallMs: 2_000,
    }),
    firstMate: { converse: async () => {}, spokenOnCall: () => {} },
    card: (id) => cards.get(id),
    cardActs: host,
    onEvent: () => () => {},
    recordUsage: () => {},
  });
});

afterEach(async () => {
  await standIn.stop();
});

async function startOn(cardId: string, held = true): Promise<string> {
  const started = await calls.start({ cardId }, listener(held));
  if (!started.started) throw new Error(`call did not start: ${started.reason}`);
  await until(() => standIn.instructions()?.includes("Version: "), "the card note");
  return started.callId;
}

/** Waits for the stand-in to see something, without a fixed sleep. */
async function until<T>(read: () => T | undefined, what: string): Promise<T> {
  for (let tries = 0; tries < 400; tries += 1) {
    const value = read();
    if (value !== undefined && value !== false) return value;
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`never saw ${what}`);
}

const resultOf = (toolCall: string) =>
  standIn.received.flatMap((message) => {
    const item = message.item as { type?: string; call_id?: string; output?: string } | undefined;
    return message.type === "conversation.item.create" &&
      item?.type === "function_call_output" &&
      item.call_id === toolCall
      ? [item.output ?? ""]
      : [];
  })[0];

const answerTo = (toolCall: string) => until(() => resultOf(toolCall), `the answer to ${toolCall}`);

const lights = () => heard.flatMap((live) => (live.kind === "armed" ? [live] : []));

/** The voice presses a button; resolves to the app's answer. */
const pressOf = (button: string, version = V1) =>
  answerTo(standIn.press("card.press", undefined, { button, version }));
const confirmOf = (button: string, version = V1) =>
  answerTo(standIn.press("card.confirm", undefined, { button, version }));

/**
 * The stand-in voice says each result aloud as it gets it, as a realtime
 * voice does, so an armed press's result is its read-back: waits until the
 * call heard it say that.
 */
const readBackSaid = (label: string) =>
  until(
    () =>
      heard.some(
        (live) =>
          live.kind === "words" &&
          live.who === "first-mate" &&
          live.text.includes(`"${label}" on "Merge the footer fix?" needs the captain's yes`),
      ),
    "the read-back",
  );

/** The voice reads the button back, then the captain answers in a turn the provider takes. */
async function readBackAndYes(turn: string): Promise<void> {
  standIn.say("Put the footer fix off until Monday, are you sure?");
  standIn.takesTurn(turn);
  const yeses = () =>
    heard.filter((live) => live.kind === "words" && live.who === "captain").length;
  const before = yeses();
  standIn.hears("Yes, do it.", turn);
  await until(() => yeses() > before, "the captain's yes");
}

describe("a call's voice pressing a button held for the captain's click", () => {
  it("only arms it on the first press, lit in the window, with the read-back asked for", async () => {
    await startOn("card-footer");
    expect(standIn.instructions()).toContain(
      'monday "Ask me Monday" (needs the captain\'s yes); merge "Merge" (needs the captain\'s yes); settings "Open Settings" (stays the captain\'s click)',
    );
    expect(await pressOf("monday")).toBe(cardArmedResult("Ask me Monday", "Merge the footer fix?"));
    expect(pressed).toEqual([]);
    expect(lights()).toEqual([
      expect.objectContaining({ kind: "armed", cardId: "card-footer", actionId: "monday" }),
    ]);
  });

  it("presses it on a confirm after the read-back and the captain's next words, as the voice's, and puts the light out", async () => {
    await startOn("card-footer");
    await pressOf("monday");
    await readBackAndYes("turn-yes");
    expect(await confirmOf("monday")).toBe(cardPressedResult("Ask me Monday"));
    expect(pressed).toEqual([
      { cardId: "card-footer", actionId: "monday", through: "voice", input: "voice" },
    ]);
    expect(lights().at(-1)).toMatchObject({ cardId: null });
  });

  it("accepts the button's own words in the confirm", async () => {
    await startOn("card-footer");
    await pressOf("merge");
    await readBackAndYes("turn-yes");
    expect(await confirmOf("merge")).toBe(cardPressedResult("Merge"));
    expect(pressed.map((one) => one.actionId)).toEqual(["merge"]);
  });

  it("refuses a confirm with nothing armed, before the read-back, or before the captain spoke after it, and each drops the arm", async () => {
    await startOn("card-footer");
    expect(await confirmOf("monday")).toBe(cardActRefusedResult(CARD_ACT_REFUSALS.notArmed));

    // Sent before the voice gets the armed result, so before it says anything back.
    const early = standIn.press("card.press", undefined, { button: "monday", version: V1 });
    const confirmed = standIn.press("card.confirm", undefined, { button: "monday", version: V1 });
    expect(await answerTo(early)).toBe(cardArmedResult("Ask me Monday", "Merge the footer fix?"));
    expect(await answerTo(confirmed)).toBe(cardActRefusedResult(CARD_ACT_REFUSALS.noReadBack));
    expect(await confirmOf("monday")).toBe(cardActRefusedResult(CARD_ACT_REFUSALS.notArmed));

    await pressOf("monday");
    await readBackSaid("Ask me Monday");
    expect(await confirmOf("monday")).toBe(cardActRefusedResult(CARD_ACT_REFUSALS.notHeard));
    expect(await confirmOf("monday")).toBe(cardActRefusedResult(CARD_ACT_REFUSALS.notArmed));
    expect(pressed).toEqual([]);
    expect(lights().at(-1)).toMatchObject({ cardId: null });
  });

  it("never counts a captain's turn the provider took before the read-back, written out late", async () => {
    await startOn("card-footer");
    standIn.takesTurn("turn-before");
    await pressOf("monday");
    await readBackSaid("Ask me Monday");
    standIn.hears("Put it off to Monday.", "turn-before");
    expect(await confirmOf("monday")).toBe(cardActRefusedResult(CARD_ACT_REFUSALS.notHeard));
    expect(pressed).toEqual([]);
  });

  it("refuses a confirm of another button than the one armed", async () => {
    await startOn("card-footer");
    await pressOf("monday");
    await readBackAndYes("turn-yes");
    expect(await confirmOf("merge")).toBe(cardActRefusedResult(CARD_ACT_REFUSALS.otherButton));
    expect(pressed).toEqual([]);
  });

  it("drops the arm on another press, a new card in front, a new version or the call's end", async () => {
    const callId = await startOn("card-footer");
    const dropped = async (drop: () => unknown) => {
      await pressOf("monday");
      const lit = lights().length;
      await drop();
      await until(() => lights().length > lit, "the light going out");
      expect(lights().at(-1)).toMatchObject({ cardId: null });
    };

    await dropped(() => pressOf("wait"));
    expect(pressed.map((one) => one.actionId)).toEqual(["wait"]);

    await dropped(() => calls.card(callId, RELEASE.id));
    calls.card(callId, "card-footer");
    await readBackAndYes("turn-1");
    expect(await confirmOf("monday")).toBe(cardActRefusedResult(CARD_ACT_REFUSALS.notArmed));

    await dropped(() => {
      cards.set("card-footer", footerAt("offer-footer-2"));
      calls.cardsChanged();
    });
    await readBackAndYes("turn-2");
    expect(await confirmOf("monday", "offer-footer-2/life-footer")).toBe(
      cardActRefusedResult(CARD_ACT_REFUSALS.notArmed),
    );

    await pressOf("monday", "offer-footer-2/life-footer");
    const lit = lights().length;
    calls.end(callId);
    expect(lights().length).toBe(lit);
    expect(pressed.map((one) => one.actionId)).toEqual(["wait"]);
  });

  it("refuses a click-only button at once, armed or confirmed", async () => {
    await startOn("card-footer");
    expect(await pressOf("settings")).toBe(
      cardActRefusedResult(CARD_ACT_REFUSALS.clickOnly("Open Settings")),
    );
    expect(await confirmOf("settings")).toBe(cardActRefusedResult(CARD_ACT_REFUSALS.notArmed));
    expect(pressed).toEqual([]);
    expect(lights()).toEqual([]);
  });

  it("leaves a held button to the click for a window that cannot light it", async () => {
    await startOn("card-footer", false);
    expect(await pressOf("monday")).toBe(
      cardActRefusedResult(CARD_ACT_REFUSALS.clickOnly("Ask me Monday")),
    );
    expect(lights()).toEqual([]);
  });

  it("hands the window holding the call the task's browser a confirmed hand-off opens", async () => {
    await startOn("card-footer");
    await pressOf("browser");
    await readBackAndYes("turn-yes");
    expect(await confirmOf("browser")).toBe(cardPressedResult("Open browser and sign in"));
    expect(heard.filter((live) => live.kind === "browser")).toEqual([
      expect.objectContaining({ kind: "browser", browser: BROWSER }),
    ]);
  });
});
