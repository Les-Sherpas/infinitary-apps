import { expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { startHomeWorkPresentation } from "./homeWorkPresentation";
import { seedTask } from "./seedTask";
import { TaskProtocol } from "./taskProtocol";
import { TaskService } from "./taskService";
import { PRESENTATION_WAIT_MS } from "./workPresentation";

// INF-15995: the start asked for its pass before the freeze recorder's first
// beat, and on a slow processor the start outlasted the pass's wait, so the
// pass ran inside the start's own stall.
it("runs the start's presentation pass a wait after the start ends, not after its ask", async () => {
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, now: () => 10_000 });
  seedTask(tasks, {
    id: "crew-1",
    title: "Inspect the input preparation",
    status: "idle",
    outcome: "Inspection recorded; waiting for the next request.",
  });
  const runs: { name: string; triggers?: readonly string[] }[] = [];
  const step = <T>(name: string, run: () => T, options?: { triggers?: readonly string[] }) => {
    runs.push({ name, triggers: options?.triggers });
    return run();
  };
  const taskProtocol = new TaskProtocol({
    tasks,
    repos: { get: () => undefined },
    cards: { listOpen: () => [], snapshot: () => [] },
    coalesceMs: 60_000,
    broadcastEvent: () => {},
    emit: () => {},
  });
  const presentation = startHomeWorkPresentation({
    tasks,
    taskProtocol,
    broadcastEvent: () => {},
    measurePass: () => {},
    step,
    passSteps: { current: () => null },
    eventSeam: { attachPresentation: () => {} },
    inbox: { onChange: () => () => {} },
    ticker: { register: () => () => {} },
  });
  try {
    // Node runs timers of one length in the order they were set, so this one
    // fires after a pass the start's ask would have set.
    await new Promise((resolve) => setTimeout(resolve, PRESENTATION_WAIT_MS));
    expect(runs).toEqual([]);
    presentation.startEnded();
    await presentation.workPresentation.settled();
    expect(runs).toEqual([{ name: "presentation-refresh", triggers: ["boot"] }]);
  } finally {
    presentation.workPresentation.dispose();
    taskProtocol.dispose();
    db.close();
  }
});
