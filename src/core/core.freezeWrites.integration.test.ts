import { expect, it, vi } from "vitest";
import { fakeHost } from "../../tests/helpers/bootedCore";
import { readFreezes } from "../../tests/helpers/freezeRecord";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { FREEZE_THRESHOLD_MS } from "./freeze/freezeRecorder";
import { startCore } from "./index";
import { appPathsFor } from "./paths";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

// This file is not about the utility-QoS clamp, so what the product spawns runs
// at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * INF-9428's captain pick: a stall's line says how many task writes were
 * committed in it. The recorder's own tests hand it a counter; this holds that
 * the booted core counts its real record's writes, and counts neither the
 * presentation pass's republished rows nor a change of what a row shows.
 */
it("notes on a stall's line the task writes committed in it, and no republished row", async () => {
  const dir = scratchDir("infinitary-core-freeze-writes-");
  process.env.PI_OFFLINE = "1";
  vi.stubEnv("INFINITARY_FREEZE_RECORDER", "1");
  const core = await startCore(fakeHost(dir).host);
  try {
    core.services.ticker.stop();
    const { tasks } = core.services;
    const holdWhileSavingThreeTasks = () => {
      const ids = ["fz-chart", "fz-buoys", "fz-tides"];
      for (const id of ids)
        tasks.create({ id, title: `Check ${id}`, prompt: "p", startPolicy: "on-request" });
      tasks.refreshPresentation(ids);
      tasks.invalidatePresentation();
      const until = performance.now() + FREEZE_THRESHOLD_MS * 8;
      while (performance.now() < until) JSON.stringify(tasks.get("fz-chart"));
    };
    holdWhileSavingThreeTasks();
    const stall = await vi.waitFor(
      () => {
        const found = readFreezes(appPathsFor(dir).freezeRecordPath).find(
          (line) =>
            "frames" in line &&
            line.frames.some((frame) => frame.name === "holdWhileSavingThreeTasks"),
        );
        if (!found) throw new Error("The stall is not in the record yet.");
        return found;
      },
      { timeout: 15_000, interval: 50 },
    );
    expect(stall).toMatchObject({ status: "completed", taskWrites: 3 });
  } finally {
    await core.dispose();
    await catalogRefreshesSettled();
    vi.unstubAllEnvs();
  }
}, 60_000);
