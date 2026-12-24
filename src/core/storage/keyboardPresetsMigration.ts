import type { AppDatabase } from "./db";

/**
 * Keyboard presets (docs/keyboard.md, "Presets"): a profile that ran a
 * version from before them keeps today's keys, Legacy. One with changed keys
 * already has its `keyboard` row, which reads as Legacy with its changes;
 * one without gets Legacy's row with nothing changed, in the form those
 * versions saved, so going back to one reads it too. A new profile gets no
 * row and starts on Vim. Deleting the row undoes it.
 */
export const keyboardPresets = (db: AppDatabase, fresh: boolean): void => {
  if (fresh) return;
  // i18n-exempt: SQL, never shown to a person
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('keyboard', ?) ON CONFLICT(key) DO NOTHING",
  ).run(JSON.stringify({ version: 1, keys: {} }));
};
