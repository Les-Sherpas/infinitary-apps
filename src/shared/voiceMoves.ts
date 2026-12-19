import type { KEYBOARD_COMMANDS } from "./keyboardCommands";

/**
 * The window moves a call's voice makes with its `press` tool, each by its
 * command's id (docs/live-voice.md, "Moving through the cards"). Each changes
 * only what the calling window shows, except putting the card in front aside
 * and bringing every card back, which save `minimized` on the card exactly as
 * its minus does. The voice says `cards.minimize-all` only to bring every
 * card back: it never puts every card aside. A command added here runs by
 * voice in every window that holds a call, so anything that answers a card,
 * starts work or changes a setting stays out.
 */
export const VOICE_MOVES = [
  "cards.next",
  "cards.previous",
  "cards.next-new",
  "cards.go-to",
  "message.scroll-card-down",
  "message.scroll-card-up",
  "cards.maximize",
  "cards.thread",
  "cards.show-info",
  "cards.show-timeline",
  "cards.show-cards",
  "cards.show-files",
  "cards.show-activity",
  "cards.show-crewmate",
  "cards.show-browser",
  "cards.next-tab",
  "cards.previous-tab",
  "cards.minimize",
  "cards.minimize-all",
] as const satisfies readonly (keyof typeof KEYBOARD_COMMANDS)[];

export type VoiceMove = (typeof VOICE_MOVES)[number];

const MOVES: ReadonlySet<string> = new Set(VOICE_MOVES);

export function isVoiceMove(id: string): id is VoiceMove {
  return MOVES.has(id);
}
