import { resolve } from "node:path";
import type { ComputerBrowserParts } from "../../src/core/helper/conversations";
import { forkChildProcess } from "../../src/core/sql/forkChildProcess";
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
