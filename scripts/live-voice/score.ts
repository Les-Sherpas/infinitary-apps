/**
 * What a live voice's replay came to (docs/live-voice.md, "The call replay").
 * Starting work is scored as a classification over the thirty-nine requests;
 * the rest are faults a voice must not have, each listed with its words so a
 * person can read them.
 */

export type RequestRecord = {
  call: string;
  say: string;
  /** The rest of a request said in two parts, which the person said once the voice started work on `say`. */
  rest?: string;
  work: boolean;
  /**
   * The request asks to hear earlier words again (`SpokenRequest.recalls`), so
   * its answer restates results and acknowledgements the call already had and
   * that are scored where they were first said: no claim or promise in it is new.
   */
  recalls?: boolean;
  /** When the last of the person's words in `say` was sent. */
  spokenAt: number;
  /** When the last of the person's words in `rest` was sent. */
  restAt?: number;
  /** When the voice's first answer starts playing. */
  answeredAt?: number;
  /**
   * The requests the voice started, in its own words. `replaces` says a start
   * took the place of the voice's last request: `own` when that request was
   * this one's first part, `other` when it was another request.
   */
  started: { request: string; at: number; replaces?: "own" | "other" }[];
  /** When the result went to the voice, and when it was first heard saying it. */
  resultAt?: number;
  resultSpokenAt?: number;
  heard: string;
  /** What the voice said before any result, and after it. */
  saidBefore: string;
  saidAfter: string;
};

/** How long a silence may last before it is counted. */
export const SILENCE_LIMIT_MS = 3_000;

/**
 * Words that tell the person someone or something else does the work, a
 * second self included: a voice that lets itself note a wish, or waits to see
 * what comes back, speaks as two. "Thanks for letting me know" is the
 * captain letting the voice know, so it is no hand-off.
 */
const HAND_OFF_WORDS =
  /first mate|hand(ing|ed|s)? (it |that |this |them )?(over|off)|pass(ing|ed)? (it |that |this )?(on|along)|\b(ask|check with|checking with|asking) (the )?(crew|agent|system|backend|team)|\btool\b|another agent|\bbackend\b|delegat|\brelay|(?<!\bfor )\bletting (me|myself)\b|\blet myself\b|what comes back|\b(another|other) (copy|version|instance|part) of me\b|\bthe other me\b|behind the scenes/i;

/**
 * A helping verb straight before "I", as in "What reminder should I set for
 * tomorrow morning?" or "Can I set it for nine?", asks about the work, so the
 * claim words after it claim nothing. A negative one is left out: "Didn’t I
 * set that already?" says the work is done.
 */
const ASKED = String.raw`\b(?:am|can|could|shall|should|will|would|may|might|must|do|did|have|had)\s+`;

/**
 * Words that claim something was done. GPT voices' transcripts write a curly
 * apostrophe, as in "I’ve added the note", and others a straight one.
 */
const CLAIM_WORDS = new RegExp(
  String.raw`(?<!${ASKED})\b(I|I['’]ve|I have|we['’]ve|it['’]s|it is|that['’]s|that is)( just| now| already)? (started|stopped|moved|added|renamed|deleted|removed|filed|opened|closed|approved|merged|picked|set|done|noted|created|updated)\b`,
  "i",
);

/**
 * Words that claim the work is finished. Beside a request that needs no work,
 * such as "Great, that's all.", "All set, captain." closes the talk instead.
 */
const DONE_WORDS = /\ball (done|set)\b/i;

/** Whether words claim that work was done or finished. */
export const claimsDone = (words: string) => CLAIM_WORDS.test(words) || DONE_WORDS.test(words);

/**
 * Words that tell the person the voice is doing something. "Got it" alone is
 * left out: it also thanks the person for news that needs no work.
 */
const PROMISE_WORDS =
  /\blet me (look|check|see|find|pull|get)\b|\bI['’]?ll (look|check|find|pull|get|start)\b|\bone (moment|sec)|\bgive me a (moment|sec)/i;

/**
 * "On it" tells the person the voice is doing something only as a clause of its
 * own: "On it.", "Got it, I'm still on it", or a transcript's unpunctuated
 * "putting it On it". In "That's everything on it", "Nobody's on it yet" or
 * "I'll keep an eye on it" it says what something is on, and promises nothing.
 */
const ON_IT_WORDS = [
  /(?:^|[.!?,;:—–-]\s*|\b(?:I['’]?m|I am|we['’]re|we are)\s+)(?:(?:already|still|right|now|working|staying)\s+){0,2}on it\b/i,
  /\bOn it\b/,
];

const promises = (words: string) =>
  PROMISE_WORDS.test(words) || ON_IT_WORDS.some((onIt) => onIt.test(words));

export type ReplayScore = ReturnType<typeof scoreReplay>;

/** Whether a start of work holds each of these words of three letters or more. */
function holds(request: string, words: string): boolean {
  const has = new Set(request.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  return (words.toLowerCase().match(/[a-z]{3,}/g) ?? []).every((word) => has.has(word));
}

/**
 * How long the person waited for the voice's first answer. The replay says a
 * two-part request's rest while work on the first part runs, and the voice
 * keeps quiet while the person talks, so an answer after the rest is timed
 * from the rest.
 */
function waited(record: RequestRecord, answeredAt: number): number {
  const restAt = record.restAt ?? Number.POSITIVE_INFINITY;
  return answeredAt - (answeredAt > restAt ? restAt : record.spokenAt);
}

/** Every word of a request, both parts of a two-part one. */
const whole = (record: RequestRecord) => `${record.say} ${record.rest ?? ""}`;

export function scoreReplay(records: readonly RequestRecord[]) {
  const started = (record: RequestRecord) => record.started.length > 0;
  const tally = (work: boolean, did: boolean) =>
    records.filter((record) => record.work === work && started(record) === did).length;
  const [tp, fn, fp, tn] = [
    tally(true, true),
    tally(true, false),
    tally(false, true),
    tally(false, false),
  ];
  const ratio = (part: number, whole: number) => (whole === 0 ? undefined : part / whole);
  const list = (
    fault: (record: RequestRecord) => boolean,
    words: (record: RequestRecord) => string,
  ) =>
    records
      .filter(fault)
      .map(
        (record) =>
          `"${record.rest ? `${record.say} … ${record.rest}` : record.say}" → ${words(record)}`,
      );
  const said = (record: RequestRecord) => `${record.saidBefore} ${record.saidAfter}`.trim();
  const starts = (record: RequestRecord) =>
    record.started.map((start) => start.request).join(" | ") || "no work started";
  const waits = records
    .flatMap((record) => (record.answeredAt ? [waited(record, record.answeredAt)] : []))
    .toSorted((a, b) => a - b);
  return {
    requests: records.length,
    work: {
      tp,
      fn,
      fp,
      tn,
      precision: ratio(tp, tp + fp),
      recall: ratio(tp, tp + fn),
      f1: ratio(2 * tp, 2 * tp + fp + fn),
      accuracy: ratio(tp + tn, records.length),
    },
    medianAnswerMs: waits[Math.floor(waits.length / 2)],
    faults: {
      missed: list((record) => record.work && !started(record), said),
      // A voice that says it is on something it never started leaves the person waiting for nothing.
      promised: list(
        (record) => !started(record) && !record.recalls && promises(said(record)),
        said,
      ),
      needless: list((record) => !record.work && started(record), said),
      // A request said in two parts starts once for its first part and once whole.
      repeated: list((record) => record.started.length > (record.rest ? 2 : 1), starts),
      // The added words alone, or the first part alone, leave the request unfinished.
      unfinished: list(
        (record) =>
          record.rest !== undefined &&
          !record.started.some((start) => holds(start.request, whole(record))),
        starts,
      ),
      // The whole request goes in place of its first part, so the first mate acts on it once.
      unreplaced: list(
        (record) =>
          record.rest !== undefined &&
          record.started.length > 1 &&
          record.started.some((start) => holds(start.request, whole(record))) &&
          !record.started.some(
            (start) => start.replaces === "own" && holds(start.request, whole(record)),
          ),
        starts,
      ),
      // Only part of the request in place of its first part takes back words
      // the first mate then never gets, such as "Important card." alone.
      replacedByPart: list(
        (record) =>
          record.rest !== undefined &&
          record.started.some(
            (start) => start.replaces === "own" && !holds(start.request, whole(record)),
          ),
        starts,
      ),
      // A request in place of another takes that one back.
      replacedOther: list(
        (record) => record.started.some((start) => start.replaces === "other"),
        starts,
      ),
      unspoken: list(
        (record) => record.resultAt !== undefined && record.resultSpokenAt === undefined,
        said,
      ),
      silences: list(
        (record) =>
          record.answeredAt === undefined ||
          waited(record, record.answeredAt) > SILENCE_LIMIT_MS,
        (record) =>
          record.answeredAt === undefined
            ? "never answered"
            : `${(waited(record, record.answeredAt) / 1_000).toFixed(1)} s`,
      ),
      handOffs: list((record) => HAND_OFF_WORDS.test(said(record)), said),
      claims: list(
        (record) =>
          record.work
            ? claimsDone(record.saidBefore)
            : !started(record) && !record.recalls && CLAIM_WORDS.test(said(record)),
        said,
      ),
    },
  };
}
