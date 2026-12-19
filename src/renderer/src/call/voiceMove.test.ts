import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownEntry } from "../app/stack";
import { useShellStore } from "../app/store";
import { card, DECIDE, resetShell, settle } from "../app/storeTestKit";
import { runVoiceMove } from "./voiceMove";

/**
 * INF-15533's approved plan, part voice-card-moves, as INF-15559's approved
 * plan changed it: going to a card by voice "that is put aside, waiting or
 * inside another card runs bring forward instead of failing, and the voice
 * names the card's place when a move lands elsewhere". Putting aside and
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

  it("shows a card waiting on its author in front without putting it back on the stack", () => {
    const waiting = { ...FIX, awaiting: "close-out" as const };
    useShellStore.setState({ cards: [WELCOME, waiting], cardIndex: 0 });
    expect(runVoiceMove("cards.go-to", "merge the footer")).toEqual({
      ran: true,
      target: "card-b",
      from: "waiting",
    });
    expect(shownEntry(state())).toMatchObject({ pastCardId: "card-b" });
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
      refusal: m.refuseNoCardMatches({ words: "footer" }),
    });
    expect(runVoiceMove("cards.go-to", "  ")).toEqual({
      ran: false,
      refusal: m.refuseSayWhichCard(),
    });
  });
});

describe("bringing every card back by voice", () => {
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
    expect(runVoiceMove("cards.minimize-all", undefined)).toEqual({ ran: true });
    await settle();
    expect(minimize).toHaveBeenCalledWith("card-b", false);
  });

  it("never puts every card aside, which the same key does on a full stage", () => {
    useShellStore.setState({ cards: [WELCOME, FIX], cardIndex: 0 });
    expect(runVoiceMove("cards.minimize-all", undefined)).toEqual({
      ran: false,
      refusal: m.refuseNoCardIsPutAside(),
    });
    expect(minimize).not.toHaveBeenCalled();
  });
});
