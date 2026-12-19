import { useCallback, useLayoutEffect, useRef } from "react";
import { focusWithRing } from "../design/focus";

/** Chromium takes `focusVisible`; TypeScript's DOM types do not name it yet. */
type QuietFocusOptions = FocusOptions & { focusVisible: boolean };

/**
 * Gives focus back to the control a group's save took it from. While
 * `saving`, the group is disabled (a `<fieldset disabled>`), and Chromium
 * blurs the focused control inside it, at once or at its next frame, so
 * focus falls to the page and the next key reaches nothing the person was
 * using: an Escape closes Settings instead of the model's open levels.
 *
 * Once the save ends, focus goes back to that control while it is still
 * there and enabled and focus is still on the page, so a control the person
 * moved to meanwhile keeps it. A key's press gets the ring back
 * (`focusWithRing`); a pointer's press gets focus without one, as its click
 * gave it.
 *
 * Returns the ref for the group's element: a callback, because the group
 * may first draw after the component that holds it.
 */
export function useFocusThroughSave(saving: boolean): (group: HTMLElement | null) => () => void {
  const held = useRef<{ control: HTMLElement; ring: boolean } | null>(null);
  const pressedByKey = useRef(false);
  // Read by the blur, which can come a frame after the render that disabled the group.
  const savingNow = useRef(saving);
  savingNow.current = saving;

  const watch = useCallback((group: HTMLElement | null) => {
    const key = () => {
      pressedByKey.current = true;
    };
    const pointer = () => {
      pressedByKey.current = false;
    };
    const lost = (event: FocusEvent) => {
      const control = event.target;
      if (
        savingNow.current &&
        event.relatedTarget === null &&
        control instanceof HTMLElement &&
        control.matches(":disabled")
      )
        held.current = { control, ring: pressedByKey.current };
    };
    // Focus the person put anywhere, even if it later falls to the page, is theirs.
    const moved = () => {
      held.current = null;
    };
    group?.addEventListener("keydown", key, true);
    group?.addEventListener("pointerdown", pointer, true);
    group?.addEventListener("focusout", lost);
    document.addEventListener("focusin", moved, true);
    return () => {
      group?.removeEventListener("keydown", key, true);
      group?.removeEventListener("pointerdown", pointer, true);
      group?.removeEventListener("focusout", lost);
      document.removeEventListener("focusin", moved, true);
    };
  }, []);

  // A layout effect: the group's controls are enabled again in this commit, before the next frame draws.
  useLayoutEffect(() => {
    if (saving) return;
    const kept = held.current;
    held.current = null;
    if (!kept?.control.isConnected) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    if (kept.ring) focusWithRing(kept.control, { preventScroll: true });
    else {
      const quiet: QuietFocusOptions = { preventScroll: true, focusVisible: false };
      kept.control.focus(quiet);
    }
  }, [saving]);

  return watch;
}
