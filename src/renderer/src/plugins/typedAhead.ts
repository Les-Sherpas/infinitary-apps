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

type Held = { text: string; end: () => void };

const held = new Map<string, Held>();

/** Starts holding the letters typed in the window for `panel`'s page, until it takes them. */
export function holdTypedAhead(
  panel: string,
  target: Window | undefined = globalThis.window,
): void {
  // Outside a window, as where the asks are tested without one, nothing is typed to hold.
  if (!target) return;
  held.get(panel)?.end();
  const hold: Held = { text: "", end: () => {} };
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
