import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { selectTasks } from "./taskSelection";

/**
 * INF-8383's approved plan, part 1: the word rules of the tasks search
 * (docs/task-record.md, "Searching the record by its words"), each read
 * through a search of reports written by the record's own writer.
 */
function searchOf(reports: Record<string, string>) {
  const db = freshDatabase();
  let at = Date.parse("2026-12-01T16:00:00.000Z");
  const tasks = new TaskService({ db, strict: true, now: () => (at += 1_000) });
  for (const [id, text] of Object.entries(reports)) {
    seedTask(tasks, { id, title: `Work ${id}`, status: "running" });
    tasks.turns.recordReport(id, { text, summary: "Report" });
  }
  tasks.searchIndex?.catchUpAll();
  const found = (text: string) => selectTasks(db, { text, limit: 100, skip: 0 }).ids.slice().sort();
  return { db, found };
}

describe("the tasks search's word rules (INF-8383 part 1)", () => {
  it("keeps # with the number after it, and indexes the bare number beside it", () => {
    const { db, found } = searchOf({
      pull: "Merged PR #878 after its checks passed.",
      timing: "The search answered in 878 ms on the long record.",
    });
    expect(found("#878")).toEqual(["pull"]);
    expect(found("878")).toEqual(["pull", "timing"]);
    db.close();
  });

  it("finds a Chinese word inside a longer run of characters, as a phrase", () => {
    const { db, found } = searchOf({
      inside: "任务记录的检索功能已经完成。",
      apart: "检查索引的大小。",
    });
    expect(found("检索")).toEqual(["inside"]);
    db.close();
  });

  it("folds letter case and diacritics", () => {
    const { db, found } = searchOf({ meeting: "Moved the meeting to the café downstairs." });
    expect(found("CAFE")).toEqual(["meeting"]);
    db.close();
  });

  it("drops stop words, so they neither find nor narrow", () => {
    const { db, found } = searchOf({ batch: "Repaired the held batch.", rest: "Nothing here." });
    expect(found("the held batch")).toEqual(["batch"]);
    expect(found("the")).toEqual([]);
    db.close();
  });

  it("keeps a quoted phrase whole", () => {
    const { db, found } = searchOf({
      phrase: "The held batch waits for its repair.",
      apart: "The batch was held back by a repair.",
    });
    expect(found('"held batch"')).toEqual(["phrase"]);
    expect(found("held batch")).toEqual(["apart", "phrase"]);
    db.close();
  });
});
