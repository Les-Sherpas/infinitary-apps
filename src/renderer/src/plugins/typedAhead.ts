/**
 * Letters typed after a key's press that waits for its panel's page
 * (docs/ui-plugins.md, "A panel let go"). A page let go is born again when
 * its panel is pressed, and Find a task is meant to be followed by the
 * words to find; until the page is born, focus is still in the window, so
 * the window holds those letters for the panel and hands them over with
 * the ask (`takeTypedAhead`), and the page types them into the field its
 * ask puts focus in (`typeAhead` in ../frameRealm/panelProps.ts).
 *
 * Only plain letters are held, and Backspace takes one back. Any other key,
 * a pointer press or an input method's composing ends the hold and goes
 * where it would have gone, so a person who changes their mind is never
 * stuck. A page not born within `TYPED_AHEAD_MS` gets none of them.
 */

/** How long the window holds letters for a page that is still being born. */
export const TYPED_AHEAD_MS = 5_000;

/**
 * How long the window waits, once the page has the window's focus, for no
 * more letters to reach it before it hands over what it held.
 */
export const TYPED_AHEAD_QUIET_MS = 100;

/** The most quiet waits the hand-over takes before it hands over anyway. */
const QUIET_WAITS_MAX = 6;

type Held = { text: string; keys: number; end: () => void };

const held = new Map<string, Held>();

/** Starts holding the letters typed in the window for `panel`'s page, until it takes them. */
export function holdTypedAhead(
  panel: string,
  target: Window | undefined = globalThis.window,
): void {
  // Outside a window, as where the asks are tested without one, nothing is typed to hold.
  if (!target) return;
  held.get(panel)?.end();
  const hold: Held = { text: "", keys: 0, end: () => {} };
  const key = (event: KeyboardEvent) => {
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.isComposing;
    if (plain && [...event.key].length === 1) hold.text += event.key;
    else if (plain && event.key === "Backspace" && hold.text !== "")
      hold.text = [...hold.text].slice(0, -1).join("");
    else if (event.key === "Shift") return;
    else {
      stop();
      return;
    }
    hold.keys += 1;
    // The window's own key handlers must not see a held letter: it is the panel's.
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // Stopping ends only the listening: the letters already held still go at
  // the expiry below, whatever ended the hold.
  const stop = () => {
    target.removeEventListener("keydown", key, true);
    target.removeEventListener("pointerdown", stop, true);
  };
  // A page that is not born by then may never be: its letters go, so a later
  // page of the panel is never handed words typed for another moment.
  const timer = target.setTimeout(() => {
    stop();
    if (held.get(panel) === hold) held.delete(panel);
  }, TYPED_AHEAD_MS);
  hold.end = () => {
    stop();
    target.clearTimeout(timer);
  };
  target.addEventListener("keydown", key, true);
  target.addEventListener("pointerdown", stop, true);
  held.set(panel, hold);
}

/** The letters held for `panel`'s page, ending the hold; empty when none were. */
export function takeTypedAhead(panel: string): string {
  const hold = held.get(panel);
  if (!hold) return "";
  held.delete(panel);
  hold.end();
  return hold.text;
}

/**
 * Hands `panel`'s page the letters held for it once no more reach the
 * window. Keys already on their way to the window's own page when its frame
 * takes focus still arrive here a moment later; taken at once, the hold
 * would end before them and they would reach nothing (a live run's "prbe 4").
 * Letters that reach the page itself meanwhile, the page notes as typed
 * before its field took focus, after these. Returns the way to call it off.
 */
export function settleTypedAhead(
  panel: string,
  then: (typed: string) => void,
  target: Window | undefined = globalThis.window,
): () => void {
  const hold = held.get(panel);
  if (!hold || !target) {
    then(takeTypedAhead(panel));
    return () => {};
  }
  let seen = hold.keys;
  let waits = 0;
  let timer = 0;
  const wait = () => {
    timer = target.setTimeout(() => {
      waits += 1;
      // A later press of the panel holds afresh and hands over its own letters.
      if (held.get(panel) !== hold) return then("");
      if (hold.keys !== seen && waits < QUIET_WAITS_MAX) {
        seen = hold.keys;
        wait();
        return;
      }
      then(takeTypedAhead(panel));
    }, TYPED_AHEAD_QUIET_MS);
  };
  wait();
  return () => target.clearTimeout(timer);
}
