import { takeRunBuild } from "./axiProcessBundle";

// A setup file of each Vitest project whose files fork the command process:
// there `bundleAxiProcess()` asks Vitest's own process for the run's one build
// (tests/helpers/axiProcessRunBundle.ts) rather than building in this worker.
takeRunBuild(async () => (await import("virtual:infinitary-axi-process")).default);
