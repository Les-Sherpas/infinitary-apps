import { ElementType, parseDocument } from "htmlparser2";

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
function guardPlace(kind: "classic" | "module", text: string): { at: number; guard: string } {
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

/**
 * The type strings a browser runs as a classic script (the HTML standard's
 * JavaScript MIME type essence matches), compared after trimming and
 * lowercasing as it does.
 */
const CLASSIC_TYPES = new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

const ASCII_WHITESPACE_ENDS = /^[\t\n\f\r ]+|[\t\n\f\r ]+$/g;

/**
 * Whether a `<script>` with these attributes runs as a classic script, a
 * module, or not at all (the HTML standard's "prepare the script element",
 * its type string). Every other type is a data block, which no browser runs
 * and so no frame pins: an import map, speculation rules and JSON included,
 * as a frame can load nothing they could name.
 */
export function scriptKind(attributes: Record<string, string>): "classic" | "module" | null {
  const { type, language } = attributes;
  if (type === "" || (type === undefined && (language === undefined || language === ""))) {
    return "classic";
  }
  const named = (type ?? `text/${language}`).replace(ASCII_WHITESPACE_ENDS, "").toLowerCase();
  if (CLASSIC_TYPES.has(named)) return "classic";
  return named === "module" ? "module" : null;
}

export type GuardedFrameScripts = {
  /** The markup with each script's guard written into it. */
  html: string;
  /** Each script's text as the frame's parser reads it, guard included, in document order: what the policy pins. */
  scripts: string[];
};

/**
 * A frame body's markup with a guard opening each inline script a browser
 * would run, and those scripts' texts to pin. A script with `src` is left
 * alone: it loads nothing under the frame policy, so its text never runs.
 * An empty one is left alone for the same reason, and a data block because
 * it never runs. The texts keep line endings as the browser's parser
 * normalizes them, so the policy's hashes cover what the browser executes.
 */
export function guardFrameScripts(html: string): GuardedFrameScripts {
  const pieces: string[] = [];
  const scripts: string[] = [];
  let copied = 0;
  const walk = (nodes: ReturnType<typeof parseDocument>["children"]): void => {
    for (const node of nodes) {
      if (node.type === ElementType.Script) {
        const kind = "src" in node.attribs ? null : scriptKind(node.attribs);
        const start = node.children[0]?.startIndex;
        const end = node.children.at(-1)?.endIndex;
        const text = node.children.map((child) => ("data" in child ? child.data : "")).join("");
        // Without its place in the markup a script gets no guard, so it is not pinned and never runs.
        if (!kind || typeof start !== "number" || typeof end !== "number" || text.length === 0) {
          continue;
        }
        // An SVG script's text is its markup with character references decoded, so its offsets
        // are not the markup's: its guard opens it, where the two agree.
        const place =
          html.slice(start, end + 1) === text
            ? guardPlace(kind, text)
            : { at: 0, guard: guardPlace(kind, "").guard };
        pieces.push(html.slice(copied, start + place.at), place.guard);
        copied = start + place.at;
        scripts.push(
          (text.slice(0, place.at) + place.guard + text.slice(place.at)).replace(/\r\n?/g, "\n"),
        );
        continue;
      }
      if ("children" in node) walk(node.children);
    }
  };
  walk(parseDocument(html, { withStartIndices: true, withEndIndices: true }).children);
  pieces.push(html.slice(copied));
  return { html: pieces.join(""), scripts };
}
