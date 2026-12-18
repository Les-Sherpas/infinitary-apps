import { rm } from "../plainFs";

/**
 * Node's own retries, with its growing delay, of a removal that met a file
 * written between reading a folder and removing it (ENOTEMPTY, EBUSY): a
 * write the wait below did not cover, such as a sidecar stamp a session
 * queued before it closed.
 */
const REMOVAL_RETRIES = 3;

/** A purged task's folder, and the close of the session the purge let go of in it. */
export type PurgedFolder = { dir: string; closed?: Promise<void> };

/**
 * Removes each purged task's folder once the session the purge let go of in
 * it has closed. A closing session still writes into its folder - its
 * record's last copy (`ClaudeRollingSession.retire`), a Pi session's last
 * lines - so a removal under that write failed with ENOTEMPTY, or the write
 * made the folder again after it. The closes and `others` (each completion
 * follower's stop, `CrewSessions.releases`) get `boundMs` together; a session
 * still closing then has its folder removed as it stands and again once it
 * closes. Every other folder is tried, so one refusal never leaves the rest;
 * the answer is the refusals, in order.
 */
export async function removePurgedFolders(
  folders: readonly PurgedFolder[],
  others: Iterable<Promise<void>>,
  boundMs: number,
): Promise<unknown[]> {
  const closed = new Set<PurgedFolder>();
  const closes = folders.flatMap((folder) =>
    folder.closed
      ? [
          // A close that fails still ends its session's writes.
          ended(folder.closed).then(() => {
            closed.add(folder);
          }),
        ]
      : [],
  );
  await within([...closes, ...others], boundMs);
  const refusals: unknown[] = [];
  for (const folder of folders) {
    const close = folder.closed;
    if (close && !closed.has(folder)) {
      // A session may never close, as a Pi run held in a callback does, so
      // its folder goes now as far as it can and again once it closes.
      void removeFolder(folder.dir)
        .catch(() => {})
        .then(() => ended(close))
        .then(() => removeFolder(folder.dir))
        .catch((caught: unknown) => {
          console.warn(
            "[crew] a purged task's folder refused removal after its session closed:",
            caught,
          );
        });
      continue;
    }
    await removeFolder(folder.dir).catch((caught: unknown) => {
      refusals.push(caught);
    });
  }
  return refusals;
}

/** Through `plainFs`, so an `.asar` file a crewmate left in its folder is removed as the file it is. */
function removeFolder(dir: string): Promise<void> {
  return rm(dir, { recursive: true, force: true, maxRetries: REMOVAL_RETRIES });
}

function ended(close: Promise<void>): Promise<void> {
  return close.then(
    () => {},
    () => {},
  );
}

function within(pending: readonly Promise<unknown>[], boundMs: number): Promise<void> {
  if (pending.length === 0) return Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, boundMs);
  });
  return Promise.race([Promise.allSettled(pending).then(() => {}), bound]).finally(() =>
    clearTimeout(timer),
  );
}
