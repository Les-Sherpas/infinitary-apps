import type { LoadRun } from "@shared/load";
import {
  type ComputerResourcesView,
  RESOURCE_DEMAND_LEASE_MS,
  RESOURCE_REFRESH_MS,
} from "@shared/resources";
import { describe, expect, it, vi } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { ComputerResourceFeed, crewAtWork } from "./computerResourceFeed";
import { crewWorkDevices } from "./homeAwake";

// INF-1621 piece 1: crew work, not a screen, must keep the shared reading alive.
describe("resource demand while crew work exists", () => {
  it("starts on task activity, shares the screen cadence, and stops when both demands end", async () => {
    vi.useFakeTimers();
    let working = false;
    let changed = () => {};
    let samples = 0;
    const feed = new ComputerResourceFeed({
      resources: {
        read: () => ({ status: "unknown", reason: "missing" }),
        refresh: async () => {
          samples++;
          return { status: "unknown", reason: "missing" };
        },
        sampledAt: () => undefined,
      },
      computers: () => [{ computerId: null, label: "This computer" }],
      onComputers: () => () => {},
      onWork: (listener) => {
        changed = listener;
        return () => {};
      },
      onContact: () => () => {},
      working: () => working,
      emit: () => {},
      now: () => Date.now(),
    });
    try {
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS);
      expect(samples).toBe(0);
      working = true;
      changed();
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS);
      expect(samples).toBe(2);
      working = false;
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS * 2);
      expect(samples).toBe(2);
    } finally {
      feed.dispose();
      vi.useRealTimers();
    }
  });
});

// INF-2420, approved on its card: a task change re-sent every computer's
// reading to every window. It re-sends only when crew work starts or a
// declared run moved, so a wait in the line still shows at once.
describe("what a task change re-sends", () => {
  it("sends when crew work starts or a declared run moves, and nothing for other task writes", async () => {
    vi.useFakeTimers();
    let working = false;
    let worked = () => {};
    let runs: LoadRun[] = [];
    const sent: ComputerResourcesView[] = [];
    const feed = new ComputerResourceFeed({
      resources: {
        read: () => ({ status: "unknown", reason: "missing" }),
        refresh: async () => ({ status: "unknown", reason: "missing" }),
        sampledAt: () => undefined,
      },
      computers: () => [{ computerId: null, label: "This computer" }],
      onComputers: () => () => {},
      onWork: (listener) => {
        worked = listener;
        return () => {};
      },
      onContact: () => () => {},
      working: () => working,
      load: () => ({ status: "fresh", runs }),
      emit: (view) => sent.push(view),
      now: () => Date.now(),
    });
    try {
      worked();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toHaveLength(0);

      working = true;
      worked();
      await vi.advanceTimersByTimeAsync(0);
      const started = sent.length;
      expect(started).toBeGreaterThan(0);

      for (let write = 0; write < 10; write++) worked();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toHaveLength(started);

      const waiting: LoadRun = {
        id: "9b2f4c1e-6a3d-4e8b-9f17-2c5d8a0e4b61",
        taskId: "eed0fad6",
        demand: { cpu: 4, memoryBytes: 8 * 1024 ** 3 },
        state: "waiting",
        ahead: 1,
        reason: "line",
      };
      runs = [waiting];
      worked();
      expect(sent).toHaveLength(started + 1);
      expect(sent.at(-1)?.computers[0]?.load?.runs).toEqual([waiting]);

      // A run's age moves on every reading (INF-7916): an older wait is not a run that moved.
      runs = [{ ...waiting, ageMs: 76 * 60_000 }];
      for (let write = 0; write < 10; write++) worked();
      expect(sent).toHaveLength(started + 1);
    } finally {
      feed.dispose();
      vi.useRealTimers();
    }
  });
});

it("polls disk only while idle and returns to full sampling when work starts", async () => {
  // The disk-watch review keeps idle checks separate from CPU, memory and load demand.
  vi.useFakeTimers();
  let working = false;
  let workChanged = () => {};
  const running = vi.fn(async () => ({ status: "unknown", reason: "missing" }) as const);
  const observed: (string | null)[] = [];
  const feed = new ComputerResourceFeed({
    resources: {
      read: () => ({ status: "unknown", reason: "missing" }),
      refresh: running,
      sampledAt: () => undefined,
    },
    computers: () => [
      { computerId: null, label: "This computer" },
      { computerId: "shop", label: "Workshop" },
    ],
    idleDisk: {
      poll: (_id, accept) => accept(),
      observe: ({ computerId }) => observed.push(computerId),
    },
    onComputers: () => () => {},
    onWork: (listener) => {
      workChanged = listener;
      return () => {};
    },
    onContact: () => () => {},
    working: () => working,
    emit: () => {},
    now: () => Date.now(),
  });
  try {
    await vi.advanceTimersByTimeAsync(5_000);
    expect(observed).toEqual([null, "shop"]);
    expect(running).not.toHaveBeenCalled();
    working = true;
    workChanged();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(observed).toEqual([null, "shop"]);
    expect(running.mock.calls).toHaveLength(6);
  } finally {
    feed.dispose();
    vi.useRealTimers();
  }
});

// The approved readings-at-rest plan: at rest with a task waiting for review,
// the background started ps, vm_stat and sysctl every two seconds because any
// active task kept the feed sampling. Only a screen's ask or crew work keeps
// it going now - a turn, a crewmate's background command, a run the load line
// holds - and placement's own ask still starts a round at rest.
describe("what keeps the feed sampling with no screen asking", () => {
  it("samples while a turn, a crewmate's command or a held run goes on, never for a task waiting on the captain", async () => {
    vi.useFakeTimers();
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
    const waiting = seedTask(tasks, {
      id: "c41f7a2e",
      title: "Fix the ledger totals",
      intent: { goal: "Fix the ledger totals.", userWords: "The ledger totals are off by a cent." },
      status: "completed",
      outcome: "Fixed the rounding in the ledger totals; the merge card is up.",
    });
    const line = { active: false };
    const jobs = new Map<string, number>();
    const crew = {
      workDevices: () =>
        crewWorkDevices({
          tasks,
          jobs: { runningByOwner: () => jobs },
          crew: { clientWorkDevices: () => [] },
        }),
    };
    let samples = 0;
    const feed = new ComputerResourceFeed({
      resources: {
        read: () => ({ status: "unknown", reason: "missing" }),
        refresh: async () => {
          samples++;
          return { status: "unknown", reason: "missing" };
        },
        sampledAt: () => undefined,
      },
      computers: () => [{ computerId: null, label: "This computer" }],
      onComputers: () => () => {},
      onWork: (listener) => tasks.onChange(() => listener()),
      onContact: () => () => {},
      working: () => crewAtWork(crew, line, { keepsAsking: () => false }),
      emit: () => {},
      now: () => Date.now(),
    });
    try {
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS * 3);
      expect(samples).toBe(0);

      await feed.readCurrent();
      expect(samples).toBe(1);
      await vi.advanceTimersByTimeAsync(RESOURCE_DEMAND_LEASE_MS + RESOURCE_REFRESH_MS);
      const afterLease = samples;
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS * 3);
      expect(samples).toBe(afterLease);

      tasks.turns.setActivity(waiting.id, "running");
      expect(samples).toBe(afterLease + 1);
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS);
      expect(samples).toBe(afterLease + 2);

      // The turn ends with the command it started still running in the background.
      jobs.set(waiting.id, 1);
      tasks.turns.setActivity(waiting.id, "idle");
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS);
      expect(samples).toBe(afterLease + 3);
      jobs.clear();
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS * 3);
      expect(samples).toBe(afterLease + 3);
      expect(tasks.get(waiting.id)?.status).toBe("active");

      // The line tells a hold's start the way LoadLine's own change does.
      line.active = true;
      tasks.invalidatePresentation("load-line");
      expect(samples).toBe(afterLease + 4);
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS);
      expect(samples).toBe(afterLease + 5);
      line.active = false;
      await vi.advanceTimersByTimeAsync(RESOURCE_REFRESH_MS * 3);
      expect(samples).toBe(afterLease + 5);
    } finally {
      feed.dispose();
      vi.useRealTimers();
    }
  });
});
