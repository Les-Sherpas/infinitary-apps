import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** The journal keeps its newest lines within this size; the oldest half drops. */
export const JOURNAL_MAX_BYTES = 1024 * 1024;
/** The line's journal sits beside its saved holds. */
export const JOURNAL_FILE = "journal.jsonl";

/** Diagnostic only: a failed journal write never changes admission. */
export function appendJournal(file: string, entry: object): void {
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    if (statSync(file).size <= JOURNAL_MAX_BYTES) return;
    const text = readFileSync(file);
    const tail = text.subarray(text.length - JOURNAL_MAX_BYTES / 2);
    const temporary = `${file}.new`;
    writeFileSync(temporary, tail.subarray(tail.indexOf(10) + 1), { mode: 0o600 });
    renameSync(temporary, file);
  } catch {
    // The journal is a record for reading later; the line's saved holds remain the truth.
  }
}
