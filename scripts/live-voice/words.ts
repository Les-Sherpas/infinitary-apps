/**
 * Which spoken request the voice's words belong to in the call replay
 * (docs/live-voice.md, "The call replay"), and when they played.
 *
 * A request spoken while the one before it still works
 * (`SpokenRequest.overlap`) gets that one's result while it is open, and a
 * voice says that result before its acknowledgement of the newer request,
 * after it, or in the same answer. So the words are sorted a sentence at a
 * time: a sentence belongs to the newest request fully spoken when it began,
 * or, when the request before that one is overlapped, to whichever of the two
 * shares more of its words. A request said again shares all of the earlier
 * one's words, so after that one's result came, a sentence naming both is that
 * result.
 *
 * The voice's audio carries no words, so a request is answered, and its result
 * spoken, only when audio plays for words sorted to it: audio that follows a
 * result may be the next request's acknowledgement instead.
 */

import type { SpokenRequest } from "./calls.ts";
import { claimsDone, type RequestRecord } from "./score.ts";

export type Spoken = RequestRecord & { request: SpokenRequest };

/** A piece of the transcript, when it came, and when its audio started playing. */
type Piece = { text: string; at: number; playsAt?: number };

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

/**
 * How long after a piece of audio the words it carries may come; other words
 * play with the next audio to come. In the saved replay runs a GPT voice's
 * transcript ran up to 1.2 s ahead of its audio and Grok's up to 0.27 s behind
 * it, with more of its audio to follow, while an answer's first words came as
 * little as 0.11 s after the audio of the answer before. So an answer's first
 * words played with that answer's own audio in all but 1 of 2,507 answers; a
 * word plays early or late by up to how far its transcript runs ahead or behind.
 */
export const WITH_AUDIO_MS = 100;

/**
 * Sorts the voice's words to the call's requests, and is the only writer of
 * each request's `quietUntil`, `answeredAt` and `resultSpokenAt`.
 */
export class VoiceWords {
  private readonly records: readonly Spoken[];
  /** The answer under way, a sentence at a time. */
  private answer: Piece[][] = [[]];
  /** The newest piece of audio: when it came and when it starts playing. */
  private audioAt: { at: number; playsAt: number } | undefined;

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
    const audio = this.audioAt && at - this.audioAt.at <= WITH_AUDIO_MS ? this.audioAt : undefined;
    const piece = (words: string): Piece =>
      audio ? { text: words, at, playsAt: audio.playsAt } : { text: words, at };
    let rest = text;
    for (let stop = SENTENCE_END.exec(rest); stop; stop = SENTENCE_END.exec(rest)) {
      const cut = stop.index + stop[0].length;
      this.answer.at(-1)?.push(piece(rest.slice(0, cut)));
      this.answer.push([]);
      rest = rest.slice(cut);
    }
    if (rest) this.answer.at(-1)?.push(piece(rest));
  }

  /** A piece of the voice's audio, which starts playing at `playsAt` and came at `at`. */
  audio(playsAt: number, at: number): void {
    const newest = this.spokenBy(at).at(-1);
    if (newest) newest.quietUntil ??= playsAt;
    for (const piece of this.answer.flat()) piece.playsAt ??= playsAt;
    this.audioAt = { at, playsAt };
  }

  /**
   * Ends the answer under way, as when the voice is cut off or the call ends.
   * A sentence that names neither request belongs to the newest one, as an
   * acknowledgement such as "Let me look." or "Adding that." does, unless it
   * claims something done: such a claim goes with the next sentence of its
   * answer weighed between the same two requests that names one, as "I’ve
   * opened it." does before "The flaky sign-in card is on your screen now."
   * Words whose audio never came were never heard, so they time nothing.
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
      // Audio plays in the order it came, so a request's first heard piece is its earliest.
      for (const piece of sentence.pieces) {
        if (piece.playsAt !== undefined) record.answeredAt ??= piece.playsAt;
        if (record.resultAt !== undefined && piece.at >= record.resultAt) {
          record.saidAfter += piece.text;
          if (piece.playsAt !== undefined) record.resultSpokenAt ??= piece.playsAt;
        } else record.saidBefore += piece.text;
      }
    });
  }

  private spokenBy(at: number): Spoken[] {
    return this.records.filter((record) => record.spokenAt > 0 && record.spokenAt <= at);
  }

  /** The requests a sentence may belong to, newest first, and the one its words pick. */
  private weigh(pieces: Piece[]): { choices: Spoken[]; pick?: Spoken } {
    const at = pieces[0]?.at ?? 0;
    const spoken = this.spokenBy(at);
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
    if (earlier !== newer)
      return { choices: [newest, before], pick: earlier > newer ? before : newest };
    // A request said again (`SpokenRequest.saidAgain`) repeats the overlapped
    // one before it, so words naming one name the other just as much. It has
    // no result of its own: once that one's result came, they tell its result.
    const result =
      newest.request.saidAgain &&
      earlier > 0 &&
      before.resultAt !== undefined &&
      at >= before.resultAt;
    return result ? { choices: [newest, before], pick: before } : { choices: [newest, before] };
  }
}
