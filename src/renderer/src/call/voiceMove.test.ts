import type { Card } from "@shared/cards";
import { setCurrentLanguage } from "@shared/i18n/current";
import { VOICE_MOVE_REFUSALS } from "@shared/voiceMoves";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownEntry } from "../app/stack";
import { useShellStore } from "../app/store";
import { card, DECIDE, resetShell, settle } from "../app/storeTestKit";
import { runVoiceMove } from "./voiceMove";

/**
 * INF-15533's approved plan, part voice-card-moves, as INF-15559's approved
 * plan changed it: going to a card by voice "that is put aside, waiting or
 * inside another card runs bring forward instead of failing, and the voice
 * names the card's place when a move lands elsewhere"; INF-15566's goal says
 * bring forward on a card waiting on its author moves nothing. Putting aside and
 * bringing back go through the minus's own request (`cards.minimize`).
 */

const state = () => useShellStore.getState();

const WELCOME = card({ id: "card-a", title: "Pick a welcome", status: "ready", actions: DECIDE });
const FIX = card({ id: "card-b", title: "Merge the footer fix", status: "ready", actions: DECIDE });
const RELEASE = card({ id: "card-c", title: "Release notes for 0.29", status: "ready" });

let minimize: ReturnType<typeof vi.fn>;
let stackThere: Card[];

beforeEach(() => {
  stackThere = [];
  minimize = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal("window", {
    infinitary: { cards: { minimize, list: vi.fn(async () => stackThere) } },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetShell();
});

describe("going to a card by voice", () => {
  it("shows a card on the stack by the words of its title, from nowhere else", () => {
    useShellStore.setState({ cards: [WELCOME, FIX, RELEASE], cardIndex: 0 });
    expect(runVoiceMove("cards.go-to", "the footer fix")).toEqual({ ran: true, target: "card-b" });
    expect(shownEntry(state())?.id).toBe("card-b");
    expect(minimize).not.toHaveBeenCalled();
  });

  it("brings a card put aside back through the minus's request, and says it was aside", async () => {
    useShellStore.setState({ cards: [WELCOME, { ...FIX, minimized: true }], cardIndex: 0 });
    stackThere = [WELCOME, FIX];
    expect(runVoiceMove("cards.go-to", "footer")).toEqual({
      ran: true,
      target: "card-b",
      from: "aside",
    });
    await settle();
    expect(minimize).toHaveBeenCalledWith("card-b", false);
    expect(shownEntry(state())?.id).toBe("card-b");
  });

  // INF-15566's approved goal: bring forward on a card waiting for its author's answer
  // "moves nothing and says when it shows".
  it("moves nothing for a card waiting on its author, and says when it comes back", () => {
    const waiting = { ...FIX, awaiting: "answer" as const };
    useShellStore.setState({ cards: [WELCOME, waiting], cardIndex: 0 });
    expect(runVoiceMove("cards.go-to", "merge the footer")).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.waitsOnItsAuthor(FIX.title),
    });
    expect(shownEntry(state())?.id).toBe("card-a");
    expect(minimize).not.toHaveBeenCalled();
  });

  it("lets through a card the project focus holds back, and says so", () => {
    useShellStore.setState({ cards: [WELCOME, FIX], heldBackCardIds: ["card-b"], cardIndex: 0 });
    expect(runVoiceMove("cards.go-to", "footer fix")).toEqual({
      ran: true,
      target: "card-b",
      from: "held-back",
    });
    expect(shownEntry(state())?.id).toBe("card-b");
  });

  it("refuses words no open card's title holds, and a closed card", () => {
    useShellStore.setState({
      cards: [
        WELCOME,
        { ...FIX, ended: { by: "firstmate", at: 1, line: "Closed by the first mate." } },
      ],
      cardIndex: 0,
    });
    expect(runVoiceMove("cards.go-to", "footer")).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.noTitleMatches("footer"),
    });
    expect(runVoiceMove("cards.go-to", "  ")).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.sayWhichCard,
    });
  });
});

describe("moves the window's own keys run", () => {
  // The command's refusals read the window: one with no dialog, viewer or card page drawn.
  beforeEach(() => {
    vi.stubGlobal("document", {
      activeElement: null,
      querySelector: () => null,
      querySelectorAll: () => [],
    });
    vi.stubGlobal("HTMLElement", class {});
    vi.stubGlobal("CSS", { escape: (text: string) => text });
  });

  it("brings back the cards put aside through the minus's request", async () => {
    useShellStore.setState({ cards: [WELCOME, { ...FIX, minimized: true }], cardIndex: 0 });
    expect(runVoiceMove("cards.minimize-all", undefined)).toEqual({
      ran: true,
      brings: ["card-b"],
    });
    await settle();
    expect(minimize).toHaveBeenCalledWith("card-b", false);
  });

  it("never puts every card aside, which the same key does on a full stage", () => {
    useShellStore.setState({ cards: [WELCOME, FIX], cardIndex: 0 });
    expect(runVoiceMove("cards.minimize-all", undefined)).toEqual({
      ran: false,
      refusal: VOICE_MOVE_REFUSALS.nothingPutAside,
    });
    expect(minimize).not.toHaveBeenCalled();
  });

  // Review of INF-15544: with Settings open every stack move was refused and no voice move
  // closed it, so the captain needed a hand to get back to the cards on a call.
  it("returns the window to its cards from Settings before the move runs", () => {
    useShellStore.setState({
      cards: [WELCOME, FIX],
      cardIndex: 0,
      readyCardId: "card-a",
      view: "settings",
    });
    expect(runVoiceMove("cards.next", undefined)).toEqual({ ran: true });
    expect(state().view).toBe("home");
  });

  // docs/i18n.md, "What stays English": refusals served to a model are English.
  it("answers the window's refusal in English whatever the app's language", () => {
    useShellStore.setState({ cards: [WELCOME], cardIndex: 0, readyCardId: "card-a" });
    setCurrentLanguage("de");
    try {
      expect(runVoiceMove("cards.show-timeline", undefined)).toEqual({
        ran: false,
        refusal: "This card is not about a task",
      });
    } finally {
      setCurrentLanguage("en");
    }
  });
});
