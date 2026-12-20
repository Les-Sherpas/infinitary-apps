/**
 * Which spoken request the voice's words belong to in the call replay
 * (docs/live-voice.md, "The call replay").
 *
 * A request spoken while the one before it still works
 * (`SpokenRequest.overlap`) gets that one's result while it is open, and a
 * voice says that result before its acknowledgement of the newer request,
 * after it, or in the same answer. So the words are sorted a sentence at a
 * time: a sentence belongs to the newest request fully spoken when it began,
 * or, when the request before that one is overlapped, to whichever of the two
 * shares more of its words.
 */

import type { SpokenRequest } from "./calls.ts";
import { claimsDone, type RequestRecord } from "./score.ts";

export type Spoken = RequestRecord & { request: SpokenRequest };

type Piece = { text: string; at: number };

/** Words any answer may hold, which tell no request from another. */
const COMMON = new Set(
  "the and but for with from into onto about that this these those there here then than they them their you your yours our are was were has have had will would can could should just now yet still also its not all any some one who what how why when where which okay sure got let".split(
    " ",
  ),
);

/** A text's words of three letters or more, without common ones or a plural's s. */
function wordsOf(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-z]{3,}/g) ?? [])
      .filter((word) => !COMMON.has(word))
      .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word)),
  );
}

/**
 * What one word may add to another and stay the same word, as "noted" does to
 * "note" and "adding" to "add".
 */
const ENDINGS = new Set(["", "d", "ed", "ing"]);

function sameWord(one: string, other: string): boolean {
  if (one.length < other.length) return sameWord(other, one);
  return one.startsWith(other) && ENDINGS.has(one.slice(other.length));
}

/** A stop that ends a sentence: one followed by a space, a capital or nothing. */
const SENTENCE_END = /[.!?]+["'”’)]*(?=\s|\p{Lu}|$)/u;

/** How long the voice stays quiet before its answer counts as finished. */
export const QUIET_MS = 1_500;

export class VoiceWords {
  private readonly records: readonly Spoken[];
  /** The answer under way, a sentence at a time. */
  private answer: Piece[][] = [[]];

  /** The call's requests, which the replay adds to as each one is spoken. */
  constructor(records: readonly Spoken[]) {
    this.records = records;
  }

  /** A piece of the voice's transcript, as it arrives. */
  add(text: string, at: number): void {
    // A transcript joins the voice's answers with no space between them, as
    // in "on your screen now.Got it" or "the card onGot it", so a capital
    // straight after another word or stop starts the next answer.
    const last = this.answer.flat().at(-1);
    if (last && /\S$/.test(last.text) && /^\p{Lu}/u.test(text)) this.end();
    else if (last && at - last.at > QUIET_MS) this.end();
    let rest = text;
    for (let stop = SENTENCE_END.exec(rest); stop; stop = SENTENCE_END.exec(rest)) {
      const cut = stop.index + stop[0].length;
      this.answer.at(-1)?.push({ text: rest.slice(0, cut), at });
      this.answer.push([]);
      rest = rest.slice(cut);
    }
    if (rest) this.answer.at(-1)?.push({ text: rest, at });
  }

  /**
   * Ends the answer under way, as when the voice is cut off or the call ends.
   * A sentence that names neither request belongs to the newest one, as an
   * acknowledgement such as "Let me look." or "Adding that." does, unless it
   * claims something done: such a claim goes with the next sentence of its
   * answer weighed between the same two requests that names one, as "I’ve
   * opened it." does before "The flaky sign-in card is on your screen now."
   */
  end(): void {
    const sentences = this.answer
      .filter((pieces) => pieces.length > 0)
      .map((pieces) => ({ pieces, ...this.weigh(pieces) }));
    this.answer = [[]];
    sentences.forEach((sentence, index) => {
      const claim = claimsDone(sentence.pieces.map((piece) => piece.text).join(""));
      const next = sentences
        .slice(index + 1)
        .find(
          (other) =>
            other.pick &&
            other.choices.length === 2 &&
            other.choices.every((record, at) => record === sentence.choices[at]),
        );
      const record = sentence.pick ?? (claim ? next?.pick : undefined) ?? sentence.choices[0];
      if (!record) return;
      for (const piece of sentence.pieces)
        if (record.resultAt !== undefined && piece.at >= record.resultAt)
          record.saidAfter += piece.text;
        else record.saidBefore += piece.text;
    });
  }

  /** The requests a sentence may belong to, newest first, and the one its words pick. */
  private weigh(pieces: Piece[]): { choices: Spoken[]; pick?: Spoken } {
    const at = pieces[0]?.at ?? 0;
    const spoken = this.records.filter((record) => record.spokenAt > 0 && record.spokenAt <= at);
    const newest = spoken.at(-1) ?? this.records[0];
    const before = spoken.at(-2);
    if (!newest) return { choices: [] };
    if (!before?.request.overlap) return { choices: [newest], pick: newest };
    const said = wordsOf(pieces.map((piece) => piece.text).join(""));
    const shared = (record: Spoken) =>
      [...wordsOf(`${record.say} ${record.request.reply}`)].filter((word) =>
        [...said].some((other) => sameWord(word, other)),
      ).length;
    const [earlier, newer] = [shared(before), shared(newest)];
    if (earlier === newer) return { choices: [newest, before] };
    return { choices: [newest, before], pick: earlier > newer ? before : newest };
  }
}
