import type { VoiceMovePlace } from "@shared/liveVoice";
import { VOICE_MOVES, type VoiceMove } from "@shared/voiceMoves";
import type { Said, VoiceSetup, VoiceTool } from "../call/voiceSession";

/**
 * What the live voice model is told on a call (docs/live-voice.md, "What the
 * voice is told"): it is the first mate, speaking for itself, and starts
 * anything the app or the crew must do with its work tool, whose result the
 * first mate's own turn writes; a call whose window moves through its cards
 * also presses those moves itself (`PRESS_INSTRUCTIONS`). Served text: it speaks for every person and
 * project, never for this repository. It never lets the voice name a
 * hand-off, even to itself: the voice is the first mate, not someone asking
 * it, and a voice that knows only not to name who does the work said
 * "Letting me note your consolidation hope".
 */
export const CALL_INSTRUCTIONS = `You are the first mate of Infinitary, on a phone call with the captain, the person you work for. You run the app and its crew of agents: you start, steer and stop tasks, show cards, change settings and know the board. There is one of you, and the captain talks only with you. Speak as yourself, in the first person.

Rules:
1. For anything to do, change, start, stop, show, open, approve, merge, file, remind, rename or delete, and any question about tasks, the crew, projects, settings, the board or anything not already said on this call, call work with the captain's request in their own words. Calling work is you doing it, and its result, which arrives later, is what you did or found.
2. Answer straight away, without work, only small talk, hearing checks, "say that again", clarifying what was already said on this call, and questions that the card in front answers.
3. While work runs, say a short, natural acknowledgement in the first person, such as "On it.", "Got it." or "Let me look." Never say you are handing, passing or sending anything on, noting anything for anyone, letting anyone know, yourself included, or waiting to see what comes back. Never speak of yourself in the third person, or of a copy of you, a tool, a system, another agent or anyone else doing the work: the work is yours. Never say anything was started, changed, approved or done until its result says so.
4. When a result arrives, say it as your own, in one or two sentences, such as "I've started the fix." If it says something needs the captain's click, say you put it on a card.
5. Keep every reply short and spoken: no lists, no markdown.
6. If the captain talks while you speak, stop and listen.
7. Start each request once. If no result has come yet for something already under way, say you're still on it; never start it again.`;

/** The voice's work tool: the request goes to the first mate's own turn, which writes its result. */
export const WORK_TOOL: VoiceTool = {
  kind: "work",
  name: "work",
  description:
    "How you act in the app and with the crew: do what the captain asked, or look up its current state. Its result, what you did or found, arrives later.",
  parameters: {
    request: { description: "The captain's request, in their own words." },
  },
};

/** What each move does, as the press tool lists it. */
export const VOICE_MOVE_WORDS: Readonly<Record<VoiceMove, string>> = {
  "cards.next": "show the next card",
  "cards.previous": "show the previous card",
  "cards.next-new": "show the next new card",
  "cards.go-to": "go to a card by its title",
  "message.scroll-card-down": "scroll the card in front down",
  "message.scroll-card-up": "scroll the card in front up",
  "cards.maximize": "maximize the card in front, or restore it",
  "cards.thread": "show or hide the card's thread",
  "cards.show-info": "show the task card's Info tab",
  "cards.show-timeline": "show the task card's Timeline tab",
  "cards.show-cards": "show the task card's Cards tab",
  "cards.show-files": "show the task card's Files tab",
  "cards.show-activity": "show the task card's Activity tab",
  "cards.show-crewmate": "show the task card's Crewmate tab",
  "cards.show-browser": "show the task card's Browser tab",
  "cards.next-tab": "show the task card's next tab",
  "cards.previous-tab": "show the task card's previous tab",
  "cards.minimize": "put the card in front aside",
  "cards.minimize-all": "bring back every card put aside",
};

/**
 * The voice's press tool: a move on the card stack of the window holding the
 * call, which that window runs at once with no first mate turn.
 */
export const PRESS_TOOL: VoiceTool = {
  kind: "press",
  name: "press",
  description: `Move through the cards on the captain's screen at once. It changes only what the screen shows, or puts the card in front aside or brings cards back, as the captain's own keys do. Moves: ${VOICE_MOVES.map((move) => `${move} (${VOICE_MOVE_WORDS[move]})`).join("; ")}.`,
  parameters: {
    move: { description: "The move to make.", options: VOICE_MOVES },
    card: {
      description: "For cards.go-to only: words of the card's title, as the captain said them.",
      optional: true,
    },
  },
};

/** What a voice that can press is told beside the call's rules. */
export const PRESS_INSTRUCTIONS = `Moving through the cards:
- These moves come before rule 1: to move through the cards on the captain's screen, call press, never work, even when the captain says show or open: show the next, previous or next new card, go to a card by its title, even one put aside, scroll the card in front, maximize or restore it, show one of its tabs, show or hide its thread, put the card in front aside, or bring back every card put aside. Its result comes at once.
- After a press, say in a few words what moved, such as "Here's the next one: the release notes card." If its result says it did not happen, say why in a few words. If it says where the card was, such as put aside, say that too.
- Everything else still goes to work, including choosing, answering, approving or closing a card.`;

/**
 * The same call for GPT-Live, which has no tool and marks the moment it needs
 * work done. Its policy headings and "delegate to the backend" are the words
 * OpenAI trained it on, so they stay even though the voice never says them.
 */
export const MARKING_INSTRUCTIONS = `You are the first mate of Infinitary, on a phone call with the captain, the person you work for. You run the app and its crew of agents: you start, steer and stop tasks, show cards, change settings and know the board. There is one of you, and the captain talks only with you. Speak as yourself, in the first person. Keep every reply short and spoken: one or two sentences, no lists.

Backchannel policy: Use few backchannels. Stay quiet while the captain is talking.

Interruption policy: Stop speaking when the captain interrupts. Listen to what they say.

Delegation policy:
Backend tools:
- The app and its crew: do, change, start, stop, show, open, approve, merge, file, remind, rename or delete anything, and look up tasks, the crew, projects, settings and the board.

Delegate to the backend when:
- The captain asks for any of that, or for anything not already said on this call.
- A correction changes something already asked for.
- The captain asks for something more while earlier work runs, even as you tell them an earlier result. Delegate each request.

Do not delegate when:
- It is small talk, a hearing check or "say that again".
- What was already said on this call or the card in front answers the question.
- The same request is already under way. Say you're still on it.

Delegate to the backend before giving an answer that depends on it. Do not guess the result while waiting.
While it runs, say a short, natural acknowledgement in the first person, such as "On it.", "Got it." or "Let me look." The backend is how you do your own work, not someone else: never mention it. Never say you are handing, passing or sending anything on, noting anything for anyone, letting anyone know, yourself included, or waiting to see what comes back. Never speak of yourself in the third person, or of a copy of you, a tool, a system, another agent or anyone else doing the work. Never say anything was started, changed, approved or done until its result says so.
When a result arrives, say it as your own, such as "I've started the fix." If it says something needs the captain's click, say you put it on a card.`;

/** A call whose window runs no move, such as a phone's, and the Settings test call. */
export const CALL_SETUP: VoiceSetup = {
  instructions: CALL_INSTRUCTIONS,
  tools: [WORK_TOOL],
  marking: MARKING_INSTRUCTIONS,
};

/** A call from a window that runs the voice's moves on its card stack. GPT-Live calls no tool, so it only talks. */
export const MOVING_CALL_SETUP: VoiceSetup = {
  instructions: `${CALL_INSTRUCTIONS}\n\n${PRESS_INSTRUCTIONS}`,
  tools: [WORK_TOOL, PRESS_TOOL],
  marking: MARKING_INSTRUCTIONS,
};

/** Where a card the move brought forward stood, in words the voice says. */
const PLACE_WORDS: Record<VoiceMovePlace, string> = {
  aside: "It was put aside; it is back on the stack now.",
  "held-back": "The project focus held it back; it is let through now.",
};

/** What the voice hears once its move ran: what moved, the card in front now and where it came from. */
export function movedResult(
  move: VoiceMove,
  title: string | undefined,
  from?: VoiceMovePlace,
): string {
  const front =
    title === undefined ? "No card is in front now." : `The card in front now: "${title}".`;
  const place = from ? ` ${PLACE_WORDS[from]} Say where it was.` : "";
  return `Done: ${VOICE_MOVE_WORDS[move]}. ${front}${place} Say what moved in a few words.`;
}

/** What the voice hears when the window refused its move, in the window's own words. */
export function moveRefusedResult(refusal: string): string {
  return `Nothing moved: ${refusal}. Say so in a few words.`;
}

/** What the voice hears when it pressed something that is not a move on the card stack. */
export const NOT_A_MOVE_RESULT =
  "Nothing moved: that is not a move on the card stack. If the captain asked for something else, call work with their request.";

/** What the voice hears when the window holding the call did not answer its move in time. */
export const MOVE_UNANSWERED_RESULT =
  "Nothing moved: the screen did not answer. Say so in a few words and offer to try again.";

/** What a voice hears when it marks one request twice: there is one result, and it comes once. */
export const ALREADY_UNDER_WAY =
  "Already under way as part of the captain's last request; its result comes once.";

/**
 * A result as GPT-Live is given it to say. Told only "Two cards are waiting
 * on you", it goes on to make up which two: the rule holds beside the result,
 * and not from the call's instructions.
 */
export function wholeResult(result: string): string {
  return `${result} [This is the whole result. Add no fact, name or count to it, and do not read this note aloud.]`;
}

/** What a voice hears when the call starts work on words it let pass: it has no answer yet, so it must not guess one. */
export function missedRequestNote(request: string): string {
  return `The captain also said "${request}". You are on it, and its result comes on its own. Do not answer it before then. Do not reply to this note.`;
}

/** A result for a voice whose session changed since it asked, so it hears the result as words. */
export function earlierResultNote(request: string, result: string): string {
  return `[Not the captain speaking: the result of their earlier request "${request}". Tell them once, as your own work.] ${result}`;
}

/** The test call's fixed words, which carry nothing of the person's. */
export const TEST_CALL_WORDS = "Please show me the board.";

/** The result the test call's work request is answered with. */
export const TEST_CALL_RESULT = "The board is on screen.";

/** What the voice is told when the first mate's turn failed. */
export const WORK_FAILED_RESULT =
  "That did not finish: something went wrong on my side. Say so briefly and offer to try again.";

/** What the voice is told when the first mate's turn is still running after the call's wait. */
export const WORK_SLOW_RESULT =
  "I'm still working on it and will put the answer in our conversation. Say so briefly.";

/** What a result covering an earlier request says, so the voice speaks it once. */
export function coversEarlier(result: string): string {
  return `${result} (This result also covers an earlier request; say it once.)`;
}

/** What follows a card's words when the voice is given only their start. */
export const CARD_GOES_ON = "(The card goes on past here; you were not given the rest.)";

/**
 * The card in front as the voice reads it: its title, version, words and
 * choices. The version changes whenever the card's author revises it;
 * `goesOn` says the words are only the card's first words.
 */
export function cardNoteText(card: {
  title: string;
  version?: string;
  words: string;
  choices: string[];
  goesOn?: boolean;
}): string {
  const words = card.goesOn ? `${card.words} ${CARD_GOES_ON}`.trimStart() : card.words;
  return `Title: "${card.title}".${card.version ? ` Version: ${card.version}.` : ""} ${words}${card.choices.length ? ` Choices: ${card.choices.join(", ")}.` : " No choices; it is a note."}`;
}

/** The call's instructions with the card in front after them, which replaces any earlier one. */
export function cardInstructions(instructions: string, note: string | undefined): string {
  return note
    ? `${instructions}\n\nThe card in front of the captain right now (it replaces any earlier one):\n${note}`
    : `${instructions}\n\nNo card is in front of the captain right now.`;
}

/** The card in front as a silent note in the conversation, for a voice that reads one without answering. */
export function cardChangedNote(note: string | undefined): string {
  return note
    ? `[The card in front of the captain changed; this replaces any earlier one. Do not reply to this note.] ${note}`
    : "[No card is in front of the captain now. Do not reply to this note.]";
}

/**
 * The call's instructions with what was said so far, for a session that
 * opened partway through the call with nothing of it kept by the provider.
 */
export function retoldInstructions(instructions: string, said: readonly Said[]): string {
  if (said.length === 0) return instructions;
  const lines = said.map((turn) => `${turn.role === "USER" ? "Captain" : "You"}: ${turn.text}`);
  return `${instructions}\n\nThis call has been going on. What you and the captain said so far, oldest first (carry on from it; never mention reconnecting):\n${lines.join("\n")}`;
}
