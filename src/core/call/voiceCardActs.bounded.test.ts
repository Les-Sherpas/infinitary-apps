import type { CardDraft } from "@shared/cardDrafts";
import { type Card, type CardAction, cardSchema } from "@shared/cards";
import { describe, expect, it } from "vitest";
import { cardConsentOn } from "../orchestrator/automaticChoice";
import type { TaskRecord } from "../storage/taskRecords";
import { type VoiceCardHost, voiceCardAct } from "./voiceCardActs";

/**
 * Formal verification, bounded check (INF-15545, part voice-picks-buttons of
 * INF-15533's approved plan): "It runs only on the card in front at its
 * version", and buttons held for the captain's click stay refused to voice
 * (the captain's answer on the plan). The rule: a call's voice press reaches
 * a card's choice only for the card in front of the window holding the call,
 * at the version the voice read, on a button that version shows, and never on
 * a button with an effect, care, passed hold, critique, put-off or draft-bound
 * send, or one the card's task keeps a marked yes or a validation approval on.
 *
 * Every case up to the bound runs on the real `voiceCardAct` and the real
 * consent reader: two cards, each at either of two versions with different
 * buttons, any of them or none in front, every version the voice could name
 * (either card's either version, none or an unknown one), and every button id
 * any version shows, an unknown one and none. What the press should do is
 * worked out from the typed tables below, never from the code under test.
 */

type Version = { offerId: string; lifecycleId: string; actions: CardAction[] };

const RELEASE: Version[] = [
  {
    offerId: "offer-release-1",
    lifecycleId: "life-release-1",
    actions: [
      { id: "ship", label: "Ship it", default: true },
      { id: "hold", label: "Hold the release" },
      { id: "allow", label: "Allow for this task" },
    ],
  },
  {
    offerId: "offer-release-2",
    lifecycleId: "life-release-1",
    actions: [
      { id: "ship", label: "Ship it", default: true },
      { id: "later", label: "Ask me Monday", until: { kind: "date", at: Date.UTC(2027, 0, 4) } },
      { id: "approve-check", label: "Approve the check" },
    ],
  },
];

const MERGE: Version[] = [
  {
    offerId: "offer-merge-1",
    lifecycleId: "life-merge-1",
    actions: [
      { id: "merge", label: "Merge", default: true, effect: { kind: "merge", after: "close" } },
      { id: "careful", label: "Review carefully", care: "reviewed" },
      { id: "wait", label: "Not now" },
    ],
  },
  {
    offerId: "offer-merge-2",
    lifecycleId: "life-merge-2",
    actions: [
      {
        id: "anyway",
        label: "Merge anyway",
        passes: "checks",
        effect: { kind: "merge", after: "close" },
      },
      { id: "critique", label: "Critique the plan", critique: true },
      { id: "send", label: "Send the draft", sendDraft: "draft-1" },
      { id: "wait", label: "Not now" },
    ],
  },
];

/** The buttons that pass for a voice press, typed from the actions above. */
const PRESSABLE: Record<string, readonly string[]> = {
  "offer-release-1": ["ship", "hold", "app-decline"],
  "offer-release-2": ["ship", "app-decline"],
  "offer-merge-1": ["wait"],
  "offer-merge-2": ["wait"],
};

/** The release card's task keeps a marked yes on Allow and a validation question's approval on Approve the check. */
const RELEASE_DELIVERY = {
  allowanceOffers: [
    { card: "card-release", offer: "offer-release-1", action: "allow", covers: "github write" },
  ],
  liveValidation: {
    permissions: [
      {
        state: "requested",
        decision: { card: "card-release", offer: "offer-release-2", action: "approve-check" },
      },
    ],
  },
} as unknown as TaskRecord["delivery"];

function cardAt(id: "card-release" | "card-merge", version: Version): Card {
  return cardSchema.parse({
    id,
    taskId: id === "card-release" ? "task-release" : "task-merge",
    title: id === "card-release" ? "Pick the release day" : "Merge the footer fix?",
    body: "<p>The change is ready.</p>",
    author: "crewmate",
    meta: "Release",
    priority: 1,
    status: "ready",
    createdAt: 1000,
    offerId: version.offerId,
    lifecycleId: version.lifecycleId,
    // The stage adds the app's Decline to a decision that has no way to say no.
    actions: [
      ...version.actions,
      ...(id === "card-release" ? [{ id: "app-decline", label: "Decline" }] : []),
    ],
  });
}

const EMPTY_DRAFT = (cardId: string): CardDraft => ({
  cardId,
  revision: 0,
  answers: [],
  words: "",
  notes: [],
});

describe("formal verification: a voice press runs only on the card in front at its version", () => {
  it("presses exactly when the card is in front, at the version read, on a shown button not held for the click", () => {
    const fronts = [undefined, "card-release", "card-merge"] as const;
    const named = [
      ...[...RELEASE, ...MERGE].map((version) => `${version.offerId}/${version.lifecycleId}`),
      "",
      "offer-other/life-other",
    ];
    const buttons = [
      ...new Set([...RELEASE, ...MERGE].flatMap((v) => v.actions.map((a) => a.id))),
      "app-decline",
      "note-done",
      "",
    ];
    let cases = 0;
    let presses = 0;
    for (const front of fronts)
      for (const releaseAt of [0, 1])
        for (const mergeAt of [0, 1])
          for (const version of named)
            for (const button of buttons) {
              cases += 1;
              const shown = {
                "card-release": cardAt("card-release", RELEASE[releaseAt] as Version),
                "card-merge": cardAt("card-merge", MERGE[mergeAt] as Version),
              };
              const pressed: { cardId: string; actionId: string; offerId?: string }[] = [];
              const host: VoiceCardHost = {
                card: (id) => shown[id as keyof typeof shown],
                draft: EMPTY_DRAFT,
                changeDraft: () => ({ refused: "closed" }),
                consents: (card, actionId) =>
                  cardConsentOn(
                    card.id === "card-release" ? RELEASE_DELIVERY : undefined,
                    card.id,
                    actionId,
                  ),
                press: (cardId, actionId, _answers, submission) => {
                  pressed.push({
                    cardId,
                    actionId,
                    ...(submission.offerId ? { offerId: submission.offerId } : {}),
                  });
                  return {};
                },
                pressNote: (cardId, _answers, submission) => {
                  pressed.push({
                    cardId,
                    actionId: "note-done",
                    ...(submission.offerId ? { offerId: submission.offerId } : {}),
                  });
                  return {};
                },
                reply: () => ({}),
              };
              const result = voiceCardAct(host, front, "card.press", { button, version });
              const card = front ? shown[front] : undefined;
              const expected =
                card !== undefined &&
                version === `${card.offerId}/${card.lifecycleId}` &&
                (PRESSABLE[card.offerId ?? ""] ?? []).includes(button);
              const where = `front ${front} release v${releaseAt + 1} merge v${mergeAt + 1} version "${version}" button "${button}"`;
              if (expected) {
                presses += 1;
                expect(pressed, where).toEqual([
                  { cardId: front, actionId: button, offerId: card?.offerId },
                ]);
                expect("pressed" in result, where).toBe(true);
              } else {
                expect(pressed, where).toEqual([]);
                expect("refused" in result, where).toBe(true);
              }
            }
    // Every case of the bound ran, and both outcomes were reached.
    expect(cases).toBe(3 * 2 * 2 * named.length * buttons.length);
    expect(presses).toBeGreaterThan(0);
    expect(presses).toBeLessThan(cases);
  });
});
