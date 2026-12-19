// Cutting text to a length by whole characters.
// A plain `.slice(0, n)` counts UTF-16 code units, so a cut can land between
// the two halves of an emoji and keep a lone surrogate: a strict encoder (the
// first mate's TOON context, a phone's JSON decoder) then refuses the whole
// text, and SQLite stores the half as U+FFFD. These cuts keep the length
// limit in code units, as before, and step back one unit rather than split a
// pair.

function isHigh(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** The first `max` code units of `text`, one fewer when the cut would split a surrogate pair. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = Math.max(0, max);
  if (end > 0 && isHigh(text.charCodeAt(end - 1)) && isLow(text.charCodeAt(end))) {
    return text.slice(0, end - 1);
  }
  return text.slice(0, end);
}

/** The last `max` code units of `text`, one fewer when the cut would split a surrogate pair. */
export function cutTextEnd(text: string, max: number): string {
  if (text.length <= max) return text;
  const start = text.length - Math.max(0, max);
  if (start < text.length && isLow(text.charCodeAt(start)) && isHigh(text.charCodeAt(start - 1))) {
    return text.slice(start + 1);
  }
  return text.slice(start);
}

/** `index`, or one past it when `index` falls between the two halves of a surrogate pair. */
export function characterBoundary(text: string, index: number): number {
  return index > 0 &&
    index < text.length &&
    isHigh(text.charCodeAt(index - 1)) &&
    isLow(text.charCodeAt(index))
    ? index + 1
    : index;
}

let sentences: Intl.Segmenter | undefined;
let words: Intl.Segmenter | undefined;

/**
 * The longest start of `text` within `max` code units that ends a sentence,
 * or, when not even the first sentence fits, a word; "" when no word fits.
 * Ends follow Unicode's segmentation rules, so a line break ends a sentence
 * and a script written without spaces, such as Chinese, cuts between its
 * words. A word ends only before a space or another word: Unicode also
 * ends words inside one written run, such as `src/core` in a path or `four`
 * in `four-minute`, and a cut there leaves half of it. The locale is fixed
 * so the same text cuts the same way on every computer.
 */
export function cutAtSentenceOrWord(text: string, max: number): string {
  if (text.length <= max) return text;
  sentences ??= new Intl.Segmenter("en", { granularity: "sentence" });
  let end = 0;
  for (const { index, segment } of sentences.segment(text)) {
    const after = index + segment.trimEnd().length;
    if (after > max) break;
    end = Math.max(end, after);
  }
  if (end === 0) {
    words ??= new Intl.Segmenter("en", { granularity: "word" });
    // The end of the word just read, kept once what follows shows it stands apart.
    let wordEnd: number | undefined;
    for (const { index, segment, isWordLike } of words.segment(text)) {
      if (wordEnd !== undefined && (isWordLike || /^\s/.test(segment))) end = wordEnd;
      if (index + segment.length > max) break;
      wordEnd = isWordLike ? index + segment.length : undefined;
    }
  }
  return text.slice(0, end).trimEnd();
}
