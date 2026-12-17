import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type {
  FrameVoteQuestion,
  FrameVoteQuestionState,
  FrameVoteState,
} from "@shared/plugins/frameVoteScript";
import type { ShareKeys } from "@shared/share/sealing";
import { SHARED_QUESTIONS_MAX, type VoteSubject, voteDigests } from "@shared/share/sharedCard";

/**
 * Votes on a shared card (docs/card-links.md, "Votes"): which digest each option and button votes under, what the
 * service says of each, and the state the card's vote script and the page's "What would you do?" draw from it.
 * The service sees only digests; the page alone knows which option each one is.
 */

/** What the service said of one question digest: how many, or how they split once this browser voted. */
export type Tally = { total: number } | { counts: Record<string, number>; mine?: string };

/** One thing a press votes on, with the digests it votes under. */
export type Ballot = { subject: VoteSubject; q: string; o: string };

/** Every option of the card's questions and every button, with its digests. */
export type VoteBook = {
  /** By question name, then option value. */
  options: Map<string, Map<string, Ballot>>;
  /** By button id. */
  buttons: Map<string, Ballot>;
  /** Whether a question takes several answers, by name. */
  many: Map<string, boolean>;
};

/** Digests every option the card's vote script found and every button the card carries. */
export async function voteBook(
  keys: Pick<ShareKeys, "vote">,
  questions: readonly FrameVoteQuestion[],
  buttons: readonly { id: string }[],
): Promise<VoteBook> {
  const book: VoteBook = { options: new Map(), buttons: new Map(), many: new Map() };
  let digested = 0;
  for (const question of questions) {
    if (book.options.has(question.name)) continue;
    const options = new Map<string, Ballot>();
    for (const option of question.options) {
      // A question that takes several answers votes each tick on its own, so each tick counts toward the bound.
      if (digested >= SHARED_QUESTIONS_MAX) break;
      const subject: VoteSubject = {
        kind: question.many ? "tick" : "one",
        name: question.name,
        value: option.value,
      };
      options.set(option.value, { subject, ...(await voteDigests(keys, subject)) });
      if (question.many) digested += 1;
    }
    if (!question.many) digested += 1;
    book.options.set(question.name, options);
    book.many.set(question.name, question.many);
  }
  for (const button of buttons) {
    const subject: VoteSubject = { kind: "button", id: button.id };
    book.buttons.set(button.id, { subject, ...(await voteDigests(keys, subject)) });
  }
  return book;
}

/** What a press on an option means now: vote for it, or take this browser's vote back. */
export function pressed(
  book: VoteBook,
  tallies: ReadonlyMap<string, Tally>,
  ballot: Ballot,
): { t: "vote"; q: string; o: string } | { t: "unvote"; q: string } {
  const tally = tallies.get(ballot.q);
  const mine = tally && "counts" in tally ? tally.mine : undefined;
  return mine === ballot.o ? { t: "unvote", q: ballot.q } : { t: "vote", q: ballot.q, o: ballot.o };
}

/** How many votes a question holds, and how many each of its options does when this browser may see them. */
type Counted = { total: number; shown: boolean; counts: Map<string, number>; mine: Set<string> };

function counted(
  ballots: readonly Ballot[],
  tallies: ReadonlyMap<string, Tally>,
  many: boolean,
): Counted {
  const counts = new Map<string, number>();
  const mine = new Set<string>();
  let total = 0;
  let shown = false;
  if (many) {
    // Each tick is its own question to the service: the group shows its split once this browser ticked any of it.
    for (const ballot of ballots) {
      const tally = tallies.get(ballot.q);
      const value = ballot.subject.kind === "tick" ? ballot.subject.value : "";
      if (!tally) counts.set(value, 0);
      else if ("counts" in tally) {
        counts.set(value, tally.counts[ballot.o] ?? 0);
        if (tally.mine === ballot.o) {
          mine.add(value);
          shown = true;
        }
      } else counts.set(value, tally.total);
      total += counts.get(value) ?? 0;
    }
    return { total, shown, counts, mine };
  }
  const tally = ballots[0] ? tallies.get(ballots[0].q) : undefined;
  if (!tally) return { total: 0, shown: false, counts, mine };
  if (!("counts" in tally)) return { total: tally.total, shown: false, counts, mine };
  for (const ballot of ballots) {
    const value = ballot.subject.kind === "button" ? ballot.subject.id : ballot.subject.value;
    const count = tally.counts[ballot.o] ?? 0;
    counts.set(value, count);
    total += count;
    if (tally.mine === ballot.o) mine.add(value);
  }
  return { total, shown: mine.size > 0, counts, mine };
}

/** Who this browser is counted as: the name it typed, else its guest number. */
export type Counter = { name?: string; guest?: number };

function counterWords(counter: Counter): string {
  if (counter.name) return m.shareCountedAsName({ name: counter.name });
  if (counter.guest !== undefined)
    return m.shareCountedAsGuest({ guest: formatNumber(counter.guest) });
  return m.shareCounted();
}

/** The line under a question, and the buttons beside it, for what this browser may see now. */
function questionLine(
  count: Counted,
  closed: boolean,
  counter: Counter,
): Pick<FrameVoteQuestionState, "line" | "acts"> {
  if (closed) return { line: m.shareVotesClosed({ count: count.total }), acts: [] };
  if (count.mine.size > 0)
    return {
      line: counterWords(counter),
      acts: [
        ...(counter.name ? [] : [{ act: "name" as const, label: m.shareAddYourName() }]),
        { act: "why" as const, label: m.shareSayWhy() },
        { act: "unvote" as const, label: m.shareTakeItBack() },
      ],
    };
  if (count.total === 0) return { line: m.shareVotesNone(), acts: [] };
  return { line: m.shareVotesSoFar({ count: count.total }), acts: [] };
}

/** The state the card's vote script draws: every question's counts as this browser may see them, and its line. */
export function voteState(
  book: VoteBook,
  tallies: ReadonlyMap<string, Tally>,
  closed: boolean,
  counter: Counter,
): FrameVoteState {
  const questions: Record<string, FrameVoteQuestionState> = {};
  for (const [name, options] of book.options) {
    const many = book.many.get(name) === true;
    const count = counted([...options.values()], tallies, many);
    // Once voting closed, everyone sees how it ended.
    const shown = count.shown || (closed && count.total > 0);
    const countWords: Record<string, string> = {};
    for (const [value, n] of count.counts) countWords[value] = formatNumber(n);
    questions[name] = {
      shown,
      counts: Object.fromEntries(count.counts),
      countWords,
      mine: [...count.mine],
      ...questionLine(count, closed, counter),
    };
  }
  return { infVotes: 1, type: "state", readOnly: false, closed, questions };
}

/** "What would you do?": each button's count when shown, whether it is this browser's pick, and the line under it. */
export function buttonState(
  book: VoteBook,
  tallies: ReadonlyMap<string, Tally>,
  closed: boolean,
  counter: Counter,
): {
  shown: boolean;
  counts: Map<string, number>;
  mine: string | undefined;
  line: string;
  acts: FrameVoteQuestionState["acts"];
} {
  const count = counted([...book.buttons.values()], tallies, false);
  const shown = count.shown || (closed && count.total > 0);
  return {
    shown,
    counts: count.counts,
    mine: [...count.mine][0],
    ...questionLine(count, closed, counter),
  };
}
