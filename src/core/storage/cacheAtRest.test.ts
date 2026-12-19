import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { CACHE_REST_CHECK_MS, CACHE_REST_QUIET_CHECKS, giveCacheBackAtRest } from "./cacheAtRest";
import { type AppDatabase, openDatabase } from "./db";

// INF-15579's approved db-cache part: the record keeps its large page cache
// while work runs and gives it back once the background is at rest.

let db: AppDatabase;
let tasks: TaskService;
let gaveBack: number[];
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  db = openDatabase(scratchDir("infinitary-cache-rest-"));
  tasks = new TaskService({ db, now: () => Date.now() });
  gaveBack = [];
  stop = giveCacheBackAtRest(db, { giveBack: shrinkAndCount });
});

const shrinkAndCount = () => {
  db.pragma("shrink_memory");
  gaveBack.push(Date.now());
};

afterEach(() => {
  stop();
  db.close();
  vi.useRealTimers();
});

const noteEvery = (ms: number, times: number, taskId: string) => {
  for (let i = 0; i < times; i++) {
    tasks.note(taskId, `Ran the release checks, pass ${i + 1}.`, { news: false });
    vi.advanceTimersByTime(ms);
  }
};

it("keeps the cache while a task writes and gives it back once after the record goes quiet", () => {
  const start = Date.now();
  const task = seedTask(tasks, { id: "release", title: "Ship the release", status: "running" });
  // A turn writing a line every 20 s for ten minutes: never two quiet looks in a row.
  noteEvery(20_000, 30, task.id);
  expect(gaveBack).toEqual([]);
  const lastWrite = Date.now() - 20_000;
  vi.advanceTimersByTime(CACHE_REST_CHECK_MS * (CACHE_REST_QUIET_CHECKS + 1));
  const [given] = gaveBack;
  expect(gaveBack).toHaveLength(1);
  // The look that sees the last write comes within one look of it, and two
  // quiet looks follow it.
  expect((given ?? 0) - lastWrite).toBeGreaterThan(CACHE_REST_CHECK_MS * CACHE_REST_QUIET_CHECKS);
  expect((given ?? 0) - lastWrite).toBeLessThanOrEqual(
    CACHE_REST_CHECK_MS * (CACHE_REST_QUIET_CHECKS + 1),
  );
  expect((given ?? 0) - start).toBeGreaterThan(600_000);
  // An hour more at rest, board reads included, gives nothing back again.
  for (let i = 0; i < 120; i++) {
    tasks.list();
    vi.advanceTimersByTime(CACHE_REST_CHECK_MS);
  }
  expect(gaveBack).toHaveLength(1);
});

it("gives the cache back again after the next stretch of work ends", () => {
  const task = seedTask(tasks, { id: "backup", title: "Nightly backup", status: "running" });
  vi.advanceTimersByTime(CACHE_REST_CHECK_MS * (CACHE_REST_QUIET_CHECKS + 1));
  expect(gaveBack).toHaveLength(1);
  noteEvery(10_000, 12, task.id);
  expect(gaveBack).toHaveLength(1);
  vi.advanceTimersByTime(CACHE_REST_CHECK_MS * (CACHE_REST_QUIET_CHECKS + 1));
  expect(gaveBack).toHaveLength(2);
});

it("gives back a start's pages when nothing writes after the open", () => {
  vi.advanceTimersByTime(CACHE_REST_CHECK_MS * CACHE_REST_QUIET_CHECKS);
  expect(gaveBack).toHaveLength(1);
});

it("waits out a read still walking its rows instead of throwing from the timer", () => {
  for (const id of ["a", "b", "c"]) seedTask(tasks, { id, title: `Task ${id}`, status: "queued" });
  const walk = db.prepare("SELECT id FROM tasks ORDER BY id").iterate();
  walk.next();
  vi.advanceTimersByTime(CACHE_REST_CHECK_MS * (CACHE_REST_QUIET_CHECKS + 2));
  expect(gaveBack).toEqual([]);
  walk.return?.();
  vi.advanceTimersByTime(CACHE_REST_CHECK_MS * (CACHE_REST_QUIET_CHECKS + 1));
  expect(gaveBack).toHaveLength(1);
});

it("stops looking once the record is closed", () => {
  stop();
  stop = giveCacheBackAtRest(db, { giveBack: shrinkAndCount });
  db.close();
  vi.advanceTimersByTime(CACHE_REST_CHECK_MS * (CACHE_REST_QUIET_CHECKS + 1));
  expect(gaveBack).toEqual([]);
  db = openDatabase(scratchDir("infinitary-cache-rest-"));
});
