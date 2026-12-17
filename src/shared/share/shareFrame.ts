import { FRAME_BRIDGE_SHA256 } from "../plugins/frameScript";

/**
 * The card's frame on the page a shared link opens (docs/card-links.md, "The card's frame"): the page loads it from a
 * second address, and the card's document carries this policy, the app's own frame policy with its typefaces carried
 * inside the document. Nothing loads from anywhere, and only the scripts it names by hash run.
 */

/** The frame's first page, which writes the card's document it is handed and nothing else. */
export const FRAME_SHELL_PATH = "/frame.html";

/** The card document's policy; `scriptHashes` are the vote script's and, where they run, the card's own. */
export function shareFrameCsp(scriptHashes: readonly string[]): string {
  const scripts = [FRAME_BRIDGE_SHA256, ...scriptHashes].map((hash) => `'${hash}'`).join(" ");
  // i18n-exempt: a content security policy, read by the browser and never shown as words
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "font-src data:",
    "img-src data: blob:",
    "media-src data: blob:",
    `script-src ${scripts}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** A script's hash as a policy names it. */
export async function scriptHash(text: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  let binary = "";
  for (const byte of digest) binary += String.fromCharCode(byte);
  return `sha256-${btoa(binary)}`;
}
