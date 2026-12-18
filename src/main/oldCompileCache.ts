import { rm } from "node:fs/promises";
import { join } from "node:path";

/**
 * Removes the compiled code earlier builds kept in the data folder's
 * `compile-cache` folder (docs/architecture.md, "Loading the main code").
 * No build writes it any more and no other step removes it, so the last
 * cache-writing build's folder, about 10 MB, would stay for good. A folder
 * that cannot be removed now is tried again at the next start.
 */
export async function removeOldCompileCache(dataDir: string): Promise<void> {
  await rm(join(dataDir, "compile-cache"), { recursive: true, force: true }).catch(
    (error: unknown) => {
      console.warn(`[app] could not remove the old compile cache: ${(error as Error).message}`);
    },
  );
}
