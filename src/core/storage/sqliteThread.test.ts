import { appendFileSync, renameSync, statSync, writeFileSync } from "node:fs";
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

  // The journal reads the transcript it indexes on this thread
  // too, so no read of a growing transcript holds the main thread.
  it("reads a file's bytes from where it is asked, with the file's inode and size", async () => {
    const thread = sqliteThread();
    const dir = scratchDir("infinitary-sqlite-thread-read-");
    const path = join(dir, "transcript.jsonl");
    expect(await thread.read(path, 0, 0)).toBeUndefined();
    expect(await thread.read(join(path, "inside"), 0, 0)).toBeUndefined();
    writeFileSync(path, "first line\n");
    appendFileSync(path, "café\n");
    const { ino, size } = statSync(path);
    const whole = await thread.read(path, 0, 1024);
    expect(whole && { ...whole, bytes: Buffer.from(whole.bytes).toString() }).toEqual({
      ino,
      size,
      bytes: "first line\ncafé\n",
    });
    const part = await thread.read(path, 6, 4);
    expect(part && Buffer.from(part.bytes).toString()).toBe("line");
    expect((await thread.read(path, size, 1024))?.bytes.length).toBe(0);
    expect((await thread.read(path, size + 10, 1024))?.bytes.length).toBe(0);
    // A file renamed into the path is a new file: its own inode and size.
    const other = join(dir, "other.jsonl");
    writeFileSync(other, "x\n");
    renameSync(other, path);
    expect(await thread.read(path, 0, 1024)).toMatchObject({ ino: statSync(path).ino, size: 2 });
    expect(statSync(path).ino).not.toBe(ino);
  });
});
