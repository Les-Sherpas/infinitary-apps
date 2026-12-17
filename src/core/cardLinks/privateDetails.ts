import { createHash } from "node:crypto";
import type { PrivateDetail, PrivateDetailKind } from "@shared/cardLinks";
import { KEY_FORMATS } from "../keyFormats";

/**
 * The private details the Share panel finds in a card's words (docs/card-links.md, "The Share panel"): file paths,
 * computer names, email and network addresses, and keys in a format the app knows (`KEY_FORMATS`). An explicit list,
 * never a completeness claim: words in no form here are not found, and text inside a picture never is. Each is hidden
 * in the copy until the author shows it; a key is never shown.
 */

/** What a hidden detail or word reads as in the copy. */
export const HIDDEN_MARK = "•••••";

const LETTER = String.raw`\p{L}\p{N}`;
const SEGMENT = `[${LETTER}_.@+%-]+`;
// A segment may hold single spaces ("Application Support") only when another segment follows it, so a path at the
// end of a sentence never takes the words after it.
const INNER = `/${SEGMENT}(?: ${SEGMENT})*(?=/)`;
/** A path never ends on the period or comma that ends its sentence. */
const NO_SENTENCE_END = "(?<![.,;:!?])";
const PATHS = [
  // A path from the root, of two segments at least, or from the home folder; never one inside an address.
  new RegExp(
    `(?<![${LETTER}_:/.~%-])(?:~(?:${INNER})*/${SEGMENT}|(?:${INNER})+/${SEGMENT})${NO_SENTENCE_END}`,
    "gu",
  ),
  new RegExp(`\\bfile:\\/\\/\\/?[^\\s"'<>]+${NO_SENTENCE_END}`, "gu"),
  new RegExp(
    String.raw`\b[A-Za-z]:\\(?:[^\\\s"'<>|:*?]+\\)*[^\\\s"'<>|:*?]*${NO_SENTENCE_END}`,
    "gu",
  ),
];
const EMAIL = new RegExp(String.raw`[${LETTER}._%+-]+@[${LETTER}.-]+\.\p{L}{2,}`, "gu");
const OCTET = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;
// An IPv6 address stands apart from words: no letter, digit or underscore touches it, so code such as `std::fs` or a
// style rule's `a::before` is never one.
const V6_BEFORE = String.raw`(?<![\p{L}\p{N}_:])`;
const V6_AFTER = String.raw`(?![\p{L}\p{N}_:])`;
const ADDRESSES = [
  new RegExp(String.raw`(?<![\d.])${OCTET}(?:\.${OCTET}){3}(?![\d.]*\d)`, "gu"),
  new RegExp(String.raw`${V6_BEFORE}(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}${V6_AFTER}`, "gu"),
  new RegExp(
    String.raw`${V6_BEFORE}[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4})*::(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4})*)?${V6_AFTER}`,
    "gu",
  ),
  new RegExp(
    String.raw`\b[${LETTER}-]+(?:\.[${LETTER}-]+)*\.(?:local|lan|internal|home\.arpa)\b`,
    "gu",
  ),
];

type Found = { kind: PrivateDetailKind; start: number; end: number; text: string };

/** Earlier kinds win where two finds overlap: a key inside a path is a key. */
const RANK: Record<PrivateDetailKind, number> = {
  key: 0,
  path: 1,
  email: 2,
  address: 3,
  computer: 4,
};

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The finder for one first mate's computers: their names as it knows them, each as a whole word in any case. */
export class PrivateDetailFinder {
  private readonly computers: RegExp | undefined;

  constructor(computerNames: readonly string[]) {
    const names = [
      ...new Set(computerNames.map((name) => name.trim()).filter((name) => name.length >= 3)),
    ].sort((a, b) => b.length - a.length);
    this.computers =
      names.length > 0
        ? new RegExp(`(?<![${LETTER}])(?:${names.map(escaped).join("|")})(?![${LETTER}])`, "giu")
        : undefined;
  }

  /** Every private detail in `text`, earlier kinds first where two overlap, in the order they appear. */
  find(text: string): Found[] {
    const all: Found[] = [];
    const add = (kind: PrivateDetailKind, pattern: RegExp) => {
      for (const match of text.matchAll(pattern))
        all.push({ kind, start: match.index, end: match.index + match[0].length, text: match[0] });
    };
    for (const pattern of Object.values(KEY_FORMATS)) add("key", pattern);
    for (const pattern of PATHS) add("path", pattern);
    add("email", EMAIL);
    for (const pattern of ADDRESSES) add("address", pattern);
    if (this.computers) add("computer", this.computers);
    all.sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.end - b.start - (a.end - a.start));
    const kept: Found[] = [];
    for (const found of all)
      if (!kept.some((other) => found.start < other.end && other.start < found.end))
        kept.push(found);
    return kept.sort((a, b) => a.start - b.start);
  }
}

/** A detail's id: its kind and a digest of its words, the same in every preview of them. */
export function detailId(kind: PrivateDetailKind, text: string): string {
  return `${kind}-${createHash("sha256").update(text).digest("hex").slice(0, 16)}`;
}

/** The details found across texts, one entry per kind and words, with how often each appears. */
export function detailsIn(
  finder: PrivateDetailFinder,
  texts: Iterable<string>,
  shown: ReadonlySet<string>,
): PrivateDetail[] {
  const byId = new Map<string, PrivateDetail>();
  for (const text of texts)
    for (const found of finder.find(text)) {
      const id = detailId(found.kind, found.text);
      const known = byId.get(id);
      if (known) known.count += 1;
      else
        byId.set(id, {
          id,
          kind: found.kind,
          ...(found.kind === "key" ? {} : { text: found.text.slice(0, 400) }),
          count: 1,
          shown: found.kind !== "key" && shown.has(id),
        });
    }
  return [...byId.values()];
}

/**
 * `text` with every detail found hidden unless the author showed it - a key always - and every word the author chose
 * to hide hidden wherever it appears, in any case.
 */
export function hideIn(
  finder: PrivateDetailFinder,
  text: string,
  shown: ReadonlySet<string>,
  words: readonly string[],
): string {
  let out = "";
  let at = 0;
  for (const found of finder.find(text)) {
    if (found.kind !== "key" && shown.has(detailId(found.kind, found.text))) continue;
    out += text.slice(at, found.start) + HIDDEN_MARK;
    at = found.end;
  }
  out += text.slice(at);
  const hidden = words.map((word) => word.trim()).filter(Boolean);
  if (hidden.length === 0) return out;
  const pattern = new RegExp(
    [...hidden]
      .sort((a, b) => b.length - a.length)
      .map(escaped)
      .join("|"),
    "giu",
  );
  return out.replace(pattern, HIDDEN_MARK);
}
