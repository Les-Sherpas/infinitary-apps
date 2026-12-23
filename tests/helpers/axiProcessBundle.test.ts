import { sep } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "./axiProcessBundle";
import { AXI_PROCESS_RUN_DIR } from "./axiProcessRunBundle";

// The run's first ask waits out the command process's build in a Node process
// of its own: Mac fastest 2.1 s, so its budget is 15 s (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 15_000 });

/** The build's own peak, measured as a plain Node process's maximum resident memory (1,050 MB). */
const BUILD_PEAK_MIB = 1_000;

describe("the command process a Vitest run builds", () => {
  // Intent: INF-16717's finding, fixed under the captain's standing direction
  // to fix defects on main: src/core/placed/placedCallbacks.test.ts built the
  // command process six times in its own worker, whose heap reached the 2 GB
  // V8 gives Node on GitHub's macos-15 runner, and the worker died.
  it("is built once for the whole run, outside this file's worker", async () => {
    // Kilobytes: the most this worker has held since it started.
    const peakBefore = process.resourceUsage().maxRSS;
    const first = await bundleAxiProcess();
    const again = await bundleAxiProcess();
    const peakGrewMib = (process.resourceUsage().maxRSS - peakBefore) / 1024;

    expect(peakGrewMib).toBeLessThan(BUILD_PEAK_MIB / 4);
    expect(again).toBe(first);
    // The run's own folder, the one place every file of the run can find it.
    expect(first.startsWith(`${process.env[AXI_PROCESS_RUN_DIR]}${sep}`)).toBe(true);
  });
});
