import { expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { watchStatements } from "../../tests/helpers/statementRuns";
import { startCore } from "./index";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { openDatabase } from "./storage/db";
import { sqliteThread } from "./storage/sqliteThread";
import { recordsOfTasks } from "./storage/taskRecords";
import { seedTask } from "./tasks/seedTask";
import { TaskService } from "./tasks/taskService";

vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// INF-17504: a start whose record is in no cache waits for its open and
// active tasks' pages on the database thread, so that read must have ended
// before the start first lists those tasks on the main thread.
it("a start has read its live tasks ahead before it first lists them", async () => {
  const home = scratchDir("infinitary-live-tasks-start-");
  const saved = openDatabase(home);
  const tasks = new TaskService({ db: saved, strict: true });
  seedTask(tasks, { id: "gauge", title: "Read the harbour gauge", status: "idle" });
  seedTask(tasks, { id: "tides", title: "Plot the tide table", status: "queued" });
  const order: ("read ahead" | "listed")[] = [];
  const thread = sqliteThread();
  const through = thread.through.bind(thread);
  vi.spyOn(thread, "through").mockImplementation(async (...ask) => {
    const rows = await through(...ask);
    order.push("read ahead");
    return rows;
  });
  const restore = watchStatements(saved.prepare("SELECT 1"), ({ source }) => {
    if (source === recordsOfTasks("task_records")) order.push("listed");
  });
  saved.close();
  vi.stubEnv("PI_OFFLINE", "1");
  quotaFixture("infinitary-live-tasks-quota-");
  try {
    const core = await startCore(fakeHost(home, true).host);
    try {
      expect(order).toContain("read ahead");
      expect(order).toContain("listed");
      expect(order.lastIndexOf("read ahead")).toBeLessThan(order.indexOf("listed"));
    } finally {
      await core.dispose();
      await catalogRefreshesSettled();
    }
  } finally {
    restore();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
  }
}, 60_000);
