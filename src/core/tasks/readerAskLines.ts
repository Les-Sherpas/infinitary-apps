import { cardReplyText } from "@shared/cardAnswerLines";
import type { CardMessage } from "@shared/cards";
import type { TimelineEntry } from "@shared/timeline";
import { timelineSummaryLine } from "@shared/timelineWords";
import {
  answersWithAuthorWordsMarked,
  notesWithAuthorWordsMarked,
  readerSavedLine,
  readerWroteReplyCard,
  withReaderDataReminder,
} from "../orchestrator/readerData";
import type { AskRecord } from "../storage/askStore";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskTimeline, TimelineRecord } from "./taskTimeline";

type AskTasks = {
  get(id: string): { shape?: { unsafe_data_reader?: boolean } | null } | undefined;
  capture: { getAsk(id: string): Pick<AskRecord, "typedUnder"> | undefined };
};

type ReplyUnder = Pick<TaskTimeline, "replyUnder">;

/**
 * A captain's message as an agent reads it on any task it reached (the
 * `ask` event). A reply typed under a card whose words a reader wrote
 * (`readerWroteReplyCard`) carries those words: its notes' excerpts and
 * places and its settings' labels and proposals. The line is written again
 * from the card's thread line with them between the card's saved marks, as
 * the reader's own card read marks them, the captain's words as written and
 * the reminder after the line. A line that no longer reads as written from
 * that thread line, or whose card or line the record no longer holds, is
 * marked whole: the card's words in it can no longer be told from theirs.
 */
function servedAsk(
  event: TaskEvent,
  tasks: AskTasks,
  cards: ReplyUnder,
): { event: TaskEvent; mark: (words: string) => string } | undefined {
  if (event.kind !== "ask") return undefined;
  const askId = typeof event.data?.askId === "string" ? event.data.askId : event.ref;
  const typed = askId ? tasks.capture.getAsk(askId)?.typedUnder : undefined;
  if (!typed) return undefined;
  const { card, message } = cards.replyUnder(typed);
  if (card && !readerWroteReplyCard(tasks, card)) return undefined;
  const mark = (words: string) => readerSavedLine(`card:${typed.cardId}`, words);
  const text = (message && markedReply(event.text, message, mark)) ?? mark(event.text);
  return { event: { ...event, text: withReaderDataReminder(text) }, mark };
}

/**
 * The saved reply with the card's words marked, or undefined when it does
 * not read as `cardReplyText` writes it from its thread line. The captain's
 * part is what stands before the notes and settings that line names.
 */
function markedReply(
  saved: string,
  message: Pick<CardMessage, "notes" | "answers">,
  mark: (words: string) => string,
): string | undefined {
  const { notes, answers } = message;
  const tail = cardReplyText("", notes, answers).trim();
  const typed = !tail ? saved : saved === tail ? "" : beforeTail(saved, tail);
  if (typed === undefined || cardReplyText(typed, notes, answers).trim() !== saved)
    return undefined;
  return cardReplyText(
    typed,
    notes && notesWithAuthorWordsMarked(notes, mark),
    answers && answersWithAuthorWordsMarked(answers, mark),
  ).trim();
}

function beforeTail(saved: string, tail: string): string | undefined {
  return saved.endsWith(`\n${tail}`) ? saved.slice(0, -(tail.length + 1)) : undefined;
}

/**
 * A task's timeline as an agent reads it (the `tasks` read's `timeline`
 * field), every captain's message typed under a reader's card served with
 * the card's words marked (`servedAsk`). Its summary stays when it is
 * the served line's first line, which then holds none of the card's words,
 * and is marked whole otherwise, as when it names a note's excerpt.
 */
export function servedAskLines<T extends { entry: TimelineEntry; record: TimelineRecord | null }>(
  sources: readonly T[],
  tasks: AskTasks,
  cards: ReplyUnder,
): T[] {
  return sources.map((source) => {
    const { entry, record } = source;
    if (record?.source !== "task-event") return source;
    const served = servedAsk(record.event, tasks, cards);
    if (!served) return source;
    const summary =
      entry.summary === timelineSummaryLine(served.event.text)
        ? entry.summary
        : withReaderDataReminder(served.mark(entry.summary));
    return { ...source, entry: { ...entry, summary }, record: { ...record, event: served.event } };
  });
}
