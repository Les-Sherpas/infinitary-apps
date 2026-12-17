import { HERE } from "@shared/deviceNames";
import type { HostBrowserEngine } from "../host";
import { browserCommand } from "./commandWords";

/**
 * Google's own page refusing a sign-in ("Couldn't sign you in: This browser
 * or app may not be secure"), at `/v3/signin/rejected` and, in its older
 * flow, `/signin/rejected` on accounts.google.com.
 */
const REJECTED_PATH = /^(?:\/v\d+)?\/signin\/rejected(?:\/|$)/;

/**
 * Whether a page rests on Google's refusal of a sign-in in a browser built
 * into an app, in the built-in engine (docs/task-browser.md, "Google's
 * sign-in"). Google refuses that engine at the address step whatever
 * Infinitary does, and its rule is against embedded browsers, so the engine
 * never poses as Google Chrome: the way out is the installed Chrome, which
 * Google accepts. An installed engine's refusal is not claimed, since
 * nothing has shown Google refusing one.
 */
export function onGoogleRefusal(url: string, engine: HostBrowserEngine | undefined): boolean {
  if (engine?.kind !== "built-in") return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    parsed.hostname === "accounts.google.com" &&
    REJECTED_PATH.test(parsed.pathname)
  );
}

/**
 * What the crewmate's first look after the captain returned its browser
 * says when the page is Google's refusal in the built-in engine: asking the
 * captain again on this browser cannot help, and the captain needs to hear
 * that Google Chrome on the browser's computer is the way.
 */
export function googleRefusalPageWords(): string {
  // i18n-exempt: served only to the crewmate's model
  return `This page is Google's refusal of the sign-in: Google refuses browsers built into apps, and this browser runs Infinitary's built-in engine because no Google Chrome it can use is on ${HERE.this}. Asking the captain to sign in again in this browser cannot help. Say in your report that installing or updating Google Chrome on ${HERE.this} lets task browsers sign in to Google; once it is there, stop this browser with ${browserCommand("stop")} and open the page again with ${browserCommand("open <url>")}, and the new browser uses Chrome.`;
}
