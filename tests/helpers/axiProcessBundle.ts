import { buildLoadSupervisor } from "../../scripts/build-load-supervisor";
import { buildAxiProcess } from "./axiProcessBuild";
import { scratchDir } from "./scratchDirs";

// One holder per process, however many times a runner re-imports this module.
const RUN_BUILD = Symbol.for("infinitary.tests.axiProcessRunBuild");
const holder = globalThis as { [RUN_BUILD]?: () => Promise<string> };

/**
 * Under Vitest, `tests/helpers/axiProcessRunSetup.ts` names how a worker reads
 * the run's one build of the command process.
 */
export function takeRunBuild(read: () => Promise<string>): void {
  holder[RUN_BUILD] = read;
}

/**
 * The command process's entry (`src/core/axi/axiProcess.ts`) built into one
 * file, which a test forks with plain Node (tests/helpers/axiProcessBuild.ts).
 *
 * Under Vitest every call in a run gets the same file, built once outside
 * every test worker (tests/helpers/axiProcessRunBundle.ts). A Playwright
 * journey or a script builds it in its own process, into a folder of its own.
 */
export async function bundleAxiProcess(): Promise<string> {
  buildLoadSupervisor();
  const fromRun = holder[RUN_BUILD];
  if (fromRun) return fromRun();
  return buildAxiProcess(scratchDir("infinitary-axi-process-"));
}
