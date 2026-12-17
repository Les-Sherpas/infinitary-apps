/**
 * WebRTC in a frame (docs/live-prototype-security.md, "WebRTC"). No frame
 * policy covers it: under the sandbox and `default-src 'none'` a card's or
 * panel's own script can still make an `RTCPeerConnection` that names a
 * STUN or TURN server. The desktop window's WebRTC setting stops its UDP,
 * but Chromium still reaches a TURN server over TCP, and the phones' web
 * views have no such setting at all. So the frame's realm loses the
 * constructor before any author's code runs: every script the host lets
 * run in a frame opens with a guard that deletes it.
 *
 * A guard in the frame's first script alone would not hold. A body's script
 * can make a srcdoc frame inside the body and write into it any script whose
 * text the frame's policy pins, since that frame inherits the policy; the
 * script then runs again in a realm of its own, where nothing ran before it.
 * So the guard goes into every pinned text, and the first one to run in any
 * realm deletes the constructor there.
 *
 * This file imports nothing: the window's sandboxed preload reaches it
 * through the frame bridge (./frameScript.ts), and a sandboxed preload can
 * load no package, so one import here leaves the window without its bridge.
 * Guarding a whole body, which needs an HTML parser, is ./frameBodyGuard.ts.
 */

/**
 * A classic script's guard. At a classic script's top level `this` is the
 * window, and no declaration can rename `this`.
 */
// i18n-exempt: script a frame runs, never shown to a person
export const CLASSIC_WEBRTC_GUARD =
  "delete this.RTCPeerConnection;delete this.webkitRTCPeerConnection;";

/**
 * A module's guard. A module's `this` is undefined and any of its names,
 * `globalThis` included, can be one the module declares or imports. `eval`
 * cannot be (strict code may not bind it), and only the window's own `eval`
 * property is the window's `eval`, so the guard refuses to run the module
 * when `globalThis` names something else. It calls nothing, since a module's
 * function declarations exist before its first line runs. Run as a classic
 * script, the same text holds: a classic declaration of `globalThis` fails
 * the same check.
 */
// i18n-exempt: script a frame runs, never shown to a person
export const MODULE_WEBRTC_GUARD =
  "if(globalThis.eval!==eval)throw 0;delete globalThis.RTCPeerConnection;delete globalThis.webkitRTCPeerConnection;";

/**
 * Where a script's guard goes in its text, and the guard as written there.
 * A classic script's goes after a leading `"use strict"` directive, since a
 * directive must open its script; nothing before it runs code. A module is
 * strict without one, so its guard opens it.
 */
export function guardPlace(
  kind: "classic" | "module",
  text: string,
): { at: number; guard: string } {
  if (kind === "module") return { at: 0, guard: MODULE_WEBRTC_GUARD };
  const directive = USE_STRICT.exec(text)?.[0];
  if (!directive) return { at: 0, guard: CLASSIC_WEBRTC_GUARD };
  // A directive closed by a line break instead of a semicolon gets one, so the guard is a statement of its own.
  return {
    at: directive.length,
    guard: `${directive.endsWith(";") ? "" : ";"}${CLASSIC_WEBRTC_GUARD}`,
  };
}

/** A script's text with its guard written in. */
export function guardScript(kind: "classic" | "module", text: string): string {
  const { at, guard } = guardPlace(kind, text);
  return text.slice(0, at) + guard + text.slice(at);
}

/**
 * Whitespace and comments, then a `"use strict"` or `'use strict'` directive
 * closed by a semicolon or by the end of its line.
 */
const USE_STRICT =
  /^(?:\s|\/\/[^\n\r\u2028\u2029]*|\/\*[\s\S]*?\*\/)*(["'])use strict\1(?:[ \t]*;|(?=[ \t]*(?:\r|\n|\u2028|\u2029)))/;
