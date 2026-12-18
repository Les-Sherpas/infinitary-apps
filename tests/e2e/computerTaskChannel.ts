import { readFile } from "node:fs/promises";
import { freemem, platform, totalmem } from "node:os";
import { resolve } from "node:path";
import type { ComputerBrowserParts } from "../../src/core/helper/conversations";
import { forkChildProcess } from "../../src/core/sql/forkChildProcess";
import {
  linuxFiguresFromMeminfo,
  memoryPressureStandIn,
  readMacMemoryFacts,
  withMacMemoryFacts,
} from "../../src/main/host/resourceMemory";
import type { ResourceMemory } from "../../src/shared/resources";
import { bundleAxiProcess } from "../helpers/axiProcessBundle";

/**
 * A joined computer's task channel, as its work mode opens it over the
 * bundled command process, so a crewmate's shell there has the task commands
 * (Secrets, the load line); no page opens. Without it, `startHelper` keeps no
 * channel and those commands are not on the shell's path.
 */
export async function computerTaskChannel(): Promise<
  Omit<ComputerBrowserParts, "version" | "installedOnly">
> {
  return {
    host: {
      open: async () => {
        throw new Error("No page opens on this computer here.");
      },
    },
    spawner: forkChildProcess(await bundleAxiProcess()),
    binDir: resolve("resources/axi-bin"),
  };
}

/**
 * This computer's memory, read with the app's own Linux and Mac reads around
 * Node's total and free figures, as a work computer reads its system's. A
 * computer `startHelper` starts with no reading keeps every heavy run in its
 * line waiting, as one whose reading failed (`ResourceSampler`). Node reads no
 * purgeable memory, so a Mac reading counts none of it as free. A Mac's
 * pressure is the run's stand-in (`INFINITARY_MEMORY_PRESSURE`, set normal in
 * tests/e2e/globalSetup.ts), as a launched app's is, so a loaded runner does
 * not hold the run.
 */
export async function computerMemory(): Promise<ResourceMemory | null> {
  const base = { totalBytes: totalmem(), freeBytes: freemem() };
  if (platform() === "linux") {
    const figures = linuxFiguresFromMeminfo(await readFile("/proc/meminfo", "utf8"));
    return figures ? { ...base, availableBytes: figures.availableBytes } : null;
  }
  if (platform() === "darwin")
    return withMacMemoryFacts(
      { ...base, purgeableBytes: 0 },
      await readMacMemoryFacts(memoryPressureStandIn(process.env, false)),
    );
  return null;
}
