import type { TaskActivityLine, TaskDetail } from "../tasks.ts";
import type { TimelineReading } from "../timeline.ts";
import { englishOf, wordedLine } from "./said.ts";

/**
 * A record's Activity with each line the app saved as a fact worded now, in
 * the process's language (docs/i18n.md, "Saved facts"), the timeline reading
 * of each such line's event with it, and each reading that opens with the
 * app's own words (`textSaid`); a panel reads the words.
 */
export function wordedActivity(detail: TaskDetail): TaskDetail {
  const lines = wordedLines(detail);
  if (!lines.timeline?.some((reading) => reading.textSaid)) return lines;
  return { ...lines, timeline: lines.timeline.map(wordedReading) };
}

/**
 * A reading whose text opens with `textSaid`'s English, such as a card's
 * ending, with that opening worded now and the rest, such as the card's
 * author's note, kept as written. A reading whose text does not open with
 * that English, as from a home whose catalog words it otherwise, keeps it.
 */
function wordedReading({ textSaid, ...reading }: TimelineReading): TimelineReading {
  if (!textSaid || reading.text === null) return reading;
  const english = englishOf(textSaid);
  if (!english || !reading.text.startsWith(english)) return reading;
  const worded = wordedLine({ text: english, said: textSaid });
  return { ...reading, text: worded + reading.text.slice(english.length) };
}

function wordedLines(detail: TaskDetail): TaskDetail {
  // Each worded line's English, by its event, so the timeline reading the
  // record draws for that event shows the same words (`entry.summary`).
  const english = new Map<number, { from: string; to: string }>();
  const worded = <L extends TaskActivityLine>({ said, ...line }: L) => {
    if (!said) return line as L;
    const text = wordedLine({ text: line.text, said });
    english.set(line.id, { from: line.text, to: text });
    return { ...line, text } as L;
  };
  if (!detail.activityLog.some((row) => row.said || row.folded?.some((line) => line.said)))
    return detail;
  const activityLog = detail.activityLog.map((row) => ({
    ...worded(row),
    ...(row.folded ? { folded: row.folded.map(worded) } : {}),
  }));
  const said = (reading: NonNullable<TaskDetail["timeline"]>[number]) => {
    const { ref } = reading.entry.content;
    const ids = [
      ...(ref.source === "task-event" ? [`task-event:${ref.eventId}`] : []),
      ...reading.entry.aliases,
    ];
    for (const id of ids) {
      const line = /^task-event:\d+$/.test(id) && english.get(Number(id.slice(11)));
      if (line) return line;
    }
    return undefined;
  };
  const timeline = detail.timeline?.map((reading) => {
    const line = said(reading);
    if (!line) return reading;
    const swap = (text: string) => (text === line.from ? line.to : text);
    return {
      ...reading,
      entry: { ...reading.entry, summary: swap(reading.entry.summary) },
      text: reading.text === null ? null : swap(reading.text),
    };
  });
  return { ...detail, activityLog, ...(timeline ? { timeline } : {}) };
}

/**
 * A record's Cards row with each closed card's ending worded now, in the
 * process's language, from the fact the home saved beside its English
 * (`endingSaid`), as the past card's own line words it; the record's frame
 * shows the words it is given.
 */
export function wordedCardEndings(detail: TaskDetail): TaskDetail {
  if (!detail.cards.some((card) => card.endingSaid)) return detail;
  const cards = detail.cards.map(({ endingSaid, ...card }) =>
    endingSaid && card.ending !== undefined
      ? { ...card, ending: wordedLine({ text: card.ending, said: endingSaid }) }
      : card,
  );
  return { ...detail, cards };
}
