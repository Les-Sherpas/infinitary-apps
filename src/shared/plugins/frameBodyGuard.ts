import { ElementType, parseDocument } from "htmlparser2";
import { guardPlace } from "./frameWebRtc";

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
