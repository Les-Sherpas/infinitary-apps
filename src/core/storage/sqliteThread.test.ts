import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { sqliteThread } from "./sqliteThread";

// INF-14726: the completion journal keeps a scan's lines in one write on
// this thread, and docs/tool-repetition.md has each whole line kept with
// its position, pairing and fact together, so a write is kept whole or not at all.
describe("the database thread", () => {
  it("keeps a write whole or not at all", async () => {
    const thread = sqliteThread();
    const handle = await thread.open(
      join(scratchDir("infinitary-sqlite-thread-"), "completions.sqlite"),
      "PRAGMA journal_mode = WAL; CREATE TABLE outbox (stream TEXT, sequence INTEGER, fact TEXT, PRIMARY KEY (stream, sequence));",
    );
    try {
      await thread.write(handle, [["INSERT INTO outbox VALUES (?, ?, ?)", "s.jsonl", 1, "first"]]);
      await expect(
        thread.write(handle, [
          ["INSERT INTO outbox VALUES (?, ?, ?)", "s.jsonl", 2, "second"],
          ["INSERT INTO outbox VALUES (?, ?, ?)", "s.jsonl", 1, "first again"],
        ]),
      ).rejects.toThrow("UNIQUE constraint failed");
      expect(
        await thread.all(handle, "SELECT sequence, fact FROM outbox ORDER BY sequence"),
      ).toEqual([{ sequence: 1, fact: "first" }]);
    } finally {
      await thread.close(handle);
    }
    await expect(thread.all(handle, "SELECT 1")).rejects.toThrow("the database is not open");
  });
});
