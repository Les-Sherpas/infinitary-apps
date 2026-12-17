import { currentLanguage } from "@shared/i18n/current";
import { CHECK_SHELL_PATH } from "@shared/share/shareFrame";

/**
 * The bot check before a browser's first vote, note or report (docs/card-links.md, "The bot check, limits and
 * Report"): Cloudflare Turnstile, run only when a person first acts, so a page that is only read loads nothing from
 * anyone else. Its script runs in a frame of its own at the card frame's address (`check.html`), never in this page,
 * which holds the link's key in its address and the opened card, names and notes in memory; the frame's address
 * carries only the reader's language. Its token goes to the share service, which checks it with Cloudflare.
 */

/** How the check ended: a token, the person's own cancel, or a check that failed or could not run. */
export type TurnstileCheck = { token: string } | { failed: boolean };

function checkMessage(data: unknown): TurnstileCheck | undefined {
  if (typeof data !== "object" || data === null || (data as { infCheck?: unknown }).infCheck !== 1)
    return undefined;
  const { token, failed } = data as { token?: unknown; failed?: unknown };
  if (typeof token === "string" && token.length > 0 && token.length <= 4_096) return { token };
  if (failed === true) return { failed: true };
  return undefined;
}

/**
 * Asks for a token in a small dialog that holds the check's frame; the dialog closes by itself once the check passes,
 * which for most people needs no press. A check that cannot load, has no site key or errors is `failed`, so the page
 * says nothing was sent; the person's own cancel is not.
 */
export function askTurnstile(
  frameOrigin: string,
  heading: string,
  said: string,
  cancel: string,
): Promise<TurnstileCheck> {
  const dialog = document.createElement("dialog");
  dialog.className = "ask verify";
  const title = document.createElement("h2");
  title.textContent = heading;
  const words = document.createElement("p");
  words.textContent = said;
  const frame = document.createElement("iframe");
  frame.className = "widget";
  frame.title = heading;
  // Its own address's storage, which the check needs; the card's frames share the address but are sandboxed apart.
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.src = `${frameOrigin}${CHECK_SHELL_PATH}?lang=${encodeURIComponent(currentLanguage())}`;
  const row = document.createElement("div");
  row.className = "row";
  const stop = document.createElement("button");
  stop.type = "button";
  stop.textContent = cancel;
  row.append(stop);
  dialog.append(title, words, frame, row);
  return new Promise((resolve) => {
    let finished = false;
    const done = (check: TurnstileCheck) => {
      if (finished) return;
      finished = true;
      removeEventListener("message", heard);
      dialog.close();
      dialog.remove();
      resolve(check);
    };
    const heard = (event: MessageEvent) => {
      if (event.origin !== frameOrigin || event.source !== frame.contentWindow) return;
      const check = checkMessage(event.data);
      if (check) done(check);
    };
    addEventListener("message", heard);
    stop.addEventListener("click", () => done({ failed: false }));
    dialog.addEventListener("cancel", () => done({ failed: false }));
    document.body.append(dialog);
    dialog.showModal();
  });
}
