import { focusWithRing } from "../design/focus";
import { landOn } from "./settingsLanding";

/** What takes the focus on a landed sign-in: its code's first button or its form's field once drawn, else its row's own button. */
const PROMPT_CONTROLS =
  ".fm-sign-in-step :is(button, input):not([disabled]), [data-forge-key-form] input:not([disabled])";
const SIGN_IN_CONTROLS =
  ".fm-sign-in-step :is(button, input):not([disabled]), [data-forge-key-form] input:not([disabled]), .fm-forges-action button:not([disabled])";

/**
 * A card's sign-in landing in Settings -> Integrations (docs/integrations.md,
 * "Settings -> Integrations"): the computer's group named by `deviceId`, or
 * the first mate's computer's without one, scrolls its host's row into view
 * and marks it as a landed Settings row is marked, with the sign-in started
 * under it; a host with no row yet marks the group's foot, where its form
 * opens. Read after the drawing the landing started has been committed.
 */
export function landOnForge(
  at: { host: string; deviceId?: string },
  /** `prompt`: the sign-in is just starting, so the focus waits for its code or error rather than taking a button. */
  options: { prompt?: boolean } = {},
): void {
  requestAnimationFrame(() => {
    const group = document.querySelector(
      `[data-forge-group="${CSS.escape(at.deviceId ?? "home")}"]`,
    );
    if (!group) return;
    const host = CSS.escape(at.host);
    const row = group.querySelector(
      at.deviceId
        ? `[data-device-forge-row][data-forge-host="${host}"]`
        : `[data-forge-row="${host}"]`,
    );
    const block =
      row?.closest("[data-forge-block]") ?? group.querySelector("[data-forge-group-foot]");
    if (!(block instanceof HTMLElement)) return;
    // A code or form already drawn takes the focus before the row's own buttons, such as Commits as.
    const drawn = block.querySelector(".fm-sign-in-step, [data-forge-key-form]");
    landOn(block, drawn || options.prompt ? PROMPT_CONTROLS : SIGN_IN_CONTROLS);
    keepFocusInStep(block);
  });
}

/**
 * The computer's flow publishes a loading step whose Cancel takes the focus
 * and, on a failure, replaces it with the error's own actions. Cancel
 * leaving takes the focus with it: hand it to the step's next control, but
 * only if Cancel still held it, never from where the person moved on.
 */
function keepFocusInStep(block: HTMLElement): void {
  const doc = block.ownerDocument;
  let held: Element | null = null;
  const note = () => {
    const active = doc.activeElement;
    held = active && block.querySelector(".fm-sign-in-step")?.contains(active) ? active : null;
  };
  const watch = new MutationObserver(() => {
    if (!held || held.isConnected) {
      note();
      return;
    }
    held = null;
    if (doc.activeElement && doc.activeElement !== doc.body) return;
    const next = block.querySelector<HTMLElement>(PROMPT_CONTROLS);
    if (next) {
      focusWithRing(next);
      note();
    }
  });
  const stop = (event: Event) => {
    if (event.target instanceof Node && block.contains(event.target)) return;
    watch.disconnect();
    block.removeEventListener("focusin", note);
    doc.removeEventListener("focusin", stop, true);
    doc.removeEventListener("pointerdown", stop, true);
  };
  note();
  watch.observe(block, { childList: true, subtree: true });
  block.addEventListener("focusin", note);
  doc.addEventListener("focusin", stop, true);
  doc.addEventListener("pointerdown", stop, true);
}
