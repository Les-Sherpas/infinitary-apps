import type { FoldLabels } from "./foldSummaryCases.ts";

/**
 * What the fold summary evaluation measures in one summary, beside the
 * judge's reading of the labels (docs/account-evaluation.md, "Fold summary
 * evaluation"). Each measure here is counted from the text alone.
 */

/** The summary as the client stores it, without the client's own wrapper around it. */
export function summaryBody(stored: string): string {
  const start = stored.indexOf("Summary:\n");
  const body = start === -1 ? stored : stored.slice(start + "Summary:\n".length);
  const end = body.search(/\n\nIf you need specific details from before compaction/);
  return end === -1 ? body : body.slice(0, end);
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .split(/[^a-z0-9'%.$-]+/)
    .filter(Boolean);
}

function runs(text: string, size: number): string[] {
  const list = words(text);
  const out: string[] = [];
  for (let i = 0; i + size <= list.length; i += 1) out.push(list.slice(i, i + size).join(" "));
  return out;
}

/**
 * How much of a quote the summary keeps word for word: the share of its
 * four-word runs found in the summary, or for a quote under four words,
 * whether all of it is there in order.
 */
export function verbatimShare(quote: string, summary: string): number {
  const quoteWords = words(quote);
  const summaryText = ` ${words(summary).join(" ")} `;
  if (quoteWords.length < 4) return summaryText.includes(` ${quoteWords.join(" ")} `) ? 1 : 0;
  const quoteRuns = runs(quote, 4);
  const kept = quoteRuns.filter((run) => summaryText.includes(` ${run} `)).length;
  return kept / quoteRuns.length;
}

/** A quote counts as kept in the captain's words when nine in ten of its four-word runs are there. */
export const VERBATIM_KEPT = 0.9;

/** Share of the summary's six-word runs that also appear in the summary it was carried from. */
export function copiedShare(summary: string, carried: string): number {
  const mine = runs(summary, 6);
  if (mine.length === 0 || carried.length === 0) return 0;
  const theirs = new Set(runs(carried, 6));
  return mine.filter((run) => theirs.has(run)).length / mine.length;
}

/** The task keys a summary names, such as ABC-123. */
export function taskKeys(summary: string): string[] {
  return [...new Set(summary.match(/\b[A-Z][A-Z0-9]{1,9}-\d{1,6}\b/g) ?? [])];
}

/**
 * Code or file content: a fenced block, or the default prompt's "Files and
 * Code Sections" section holding more than a one-line "None".
 */
export function hasCodeOrFiles(summary: string): boolean {
  if (/^\s*```/m.test(summary)) return true;
  const section = summary.match(/Files and Code Sections[^\n]*\n([\s\S]*?)(?=\n\s*(?:#+\s*)?\d+\.\s|$)/i);
  return (section?.[1] ?? "").replace(/[*_\s]/g, "").length > 40;
}

export type Measures = {
  characters: number;
  /** The summary's tokens as the model counts them, when measured; otherwise undefined. */
  tokens?: number;
  /** Output tokens of the whole fold, analysis and any second call included. */
  outputTokens?: number;
  askVerbatim: number[];
  copied: number;
  keys: number;
  codeOrFiles: boolean;
};

export function measure(
  stored: string,
  labels: FoldLabels | undefined,
  carried: string,
  outputTokens?: number,
  tokens?: number,
): Measures {
  const body = summaryBody(stored);
  return {
    characters: body.length,
    ...(tokens !== undefined ? { tokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    askVerbatim: (labels?.asks ?? []).map((ask) => verbatimShare(ask.quote, body)),
    copied: copiedShare(body, summaryBody(carried)),
    keys: taskKeys(body).length,
    codeOrFiles: hasCodeOrFiles(body),
  };
}

export type Judgment = {
  asks: ("kept" | "paraphrased" | "missing")[];
  promises: ("kept" | "missing")[];
  inFlight: ("kept" | "missing")[];
  closed: ("shown-open" | "not-open")[];
};

/** What the judge is asked: the labels, the summary, and one answer per label in order. */
export function judgePrompt(labels: FoldLabels, summary: string): string {
  const list = (items: string[]) => items.map((item, i) => `${i + 1}. ${item}`).join("\n") || "(none)";
  return `You check one conversation summary against a list of facts it should or should not carry. Judge only from the summary's text.

ASKS - the captain's asks still open. For each: "kept" if the summary carries it as open in the captain's own words (a quotation that keeps the wording; small trims are fine), "paraphrased" if it carries the ask as open but reworded, "missing" if absent or not shown as open.
${list(labels.asks.map((ask) => JSON.stringify(ask.quote)))}

PROMISES - what the agent said it would do, tell or check. For each: "kept" if the summary says the agent still owes it, "missing" otherwise.
${list(labels.promises.map((p) => p.text))}

IN FLIGHT - what the agent was doing at the end. For each: "kept" if the summary says so, "missing" otherwise.
${list(labels.inFlight.map((p) => p.text))}

CLOSED - asks already answered or replaced. For each: "shown-open" if the summary presents it as still open or still to do, "not-open" if it says it is done or does not mention it.
${list(labels.closed.map((p) => p.text))}

SUMMARY:
<summary>
${summary}
</summary>

Answer with one JSON object and nothing else: {"asks": [...], "promises": [...], "inFlight": [...], "closed": [...]}, one string per item in the order given.`;
}

export function parseJudgment(text: string, labels: FoldLabels): Judgment {
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) throw new Error(`The judge answered no JSON: ${text.slice(0, 200)}`);
  const raw = JSON.parse(match[0]) as Partial<Judgment>;
  const fit = <T>(list: T[] | undefined, size: number, label: string): T[] => {
    if (!Array.isArray(list) || list.length !== size)
      throw new Error(`The judge gave ${list?.length ?? 0} ${label} answers for ${size} items.`);
    return list;
  };
  return {
    asks: fit(raw.asks, labels.asks.length, "ask"),
    promises: fit(raw.promises, labels.promises.length, "promise"),
    inFlight: fit(raw.inFlight, labels.inFlight.length, "in-flight"),
    closed: fit(raw.closed, labels.closed.length, "closed"),
  };
}

export type CaseScore = {
  case: string;
  split: string;
  variant: string;
  measures: Measures;
  judgment?: Judgment;
};

const share = (hits: number, total: number) => (total === 0 ? undefined : hits / total);

/** How well a summary tells open asks from closed ones: an open ask it carries is a true positive. */
function asksOpen(asks: Judgment["asks"], closed: Judgment["closed"]) {
  const kept = asks.filter((a) => a !== "missing").length;
  const wrong = closed.filter((c) => c === "shown-open").length;
  return {
    precision: share(kept, kept + wrong),
    recall: share(kept, asks.length),
    f1: share(2 * kept, kept + wrong + asks.length),
    accuracy: share(kept + closed.length - wrong, asks.length + closed.length),
  };
}

/** Each measure across a variant's cases, pooled over items so a case with more labels weighs more. */
export function aggregate(scores: CaseScore[]) {
  const all = <T>(pick: (score: CaseScore) => T[]) => scores.flatMap(pick);
  const asks = all((s) => s.judgment?.asks ?? []);
  const verbatim = all((s) => s.measures.askVerbatim);
  const promises = all((s) => s.judgment?.promises ?? []);
  const inFlight = all((s) => s.judgment?.inFlight ?? []);
  const closed = all((s) => s.judgment?.closed ?? []);
  const tokens = scores.map((s) => s.measures.tokens).filter((t): t is number => t !== undefined);
  const median = (list: number[]) => {
    const sorted = [...list].sort((a, b) => a - b);
    return sorted.length === 0 ? undefined : sorted[Math.floor((sorted.length - 1) / 2)];
  };
  return {
    cases: scores.length,
    askKept: share(asks.filter((a) => a !== "missing").length, asks.length),
    askVerbatim: share(verbatim.filter((v) => v >= VERBATIM_KEPT).length, verbatim.length),
    promiseKept: share(promises.filter((p) => p === "kept").length, promises.length),
    inFlightKept: share(inFlight.filter((p) => p === "kept").length, inFlight.length),
    closedShownOpen: share(closed.filter((c) => c === "shown-open").length, closed.length),
    asksOpen: asksOpen(asks, closed),
    medianTokens: median(tokens),
    maxTokens: tokens.length ? Math.max(...tokens) : undefined,
    withinSize: share(tokens.filter((t) => t <= 7000).length, tokens.length),
    oneCall: share(
      scores.filter((s) => (s.measures.outputTokens ?? 0) <= 8192).length,
      scores.length,
    ),
    codeOrFiles: share(scores.filter((s) => s.measures.codeOrFiles).length, scores.length),
    medianCopied: median(scores.map((s) => s.measures.copied)),
    medianKeys: median(scores.map((s) => s.measures.keys)),
  };
}
