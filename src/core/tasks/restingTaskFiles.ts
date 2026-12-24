import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { findFolderHolders, type HoldersReading } from "../placed/folderHolders";
import { lstat, mkdir, rename } from "../plainFs";
import { hostPlatform } from "../platform";
import { markedCaches } from "../workspace/markedCaches";
import { type CleanFiles, cleanFiles, shareFiles } from "../workspace/sharedFiles";

/**
 * Frees the disk an open task's files need not take while it rests
 * (docs/task-retention.md, "A resting task's files"). It runs on every
 * computer that holds tasks, the home and a computer that runs work alike:
 * each names its tasks and says which work now, and the rule is here once.
 *
 * What it does to a task's working copy and temporary folder:
 * - the caches their own tools mark as rebuildable go (../workspace/markedCaches.ts);
 * - files equal to the repository's clean checkout share its blocks again
 *   (../workspace/sharedFiles.ts).
 * Everything else stays, whatever its size.
 */

/** Long enough that a task between two steps of its work keeps what it just built. */
export const REST_MS = 2 * 60 * 60 * 1000;
export const RESTING_PASS_MS = 10 * 60 * 1000;
/** A first pass after an update may find every task due: it takes them in turn. */
const TASKS_PER_PASS = 10;

export type RestingTask = {
  id: string;
  /** The working copy the app made for it here, if it has one; never a folder of the person's own. */
  work: string | null;
  temp: string;
  /** When it last worked, in ms since the epoch; null when nothing says. */
  lastWorked: number | null;
};

export type RestingTaskFilesOptions = {
  /** This computer's open tasks. */
  tasks: () => readonly RestingTask[] | Promise<readonly RestingTask[]>;
  /** Whether a turn, a job or a client's background work runs for the task now. */
  working: (taskId: string) => boolean;
  /** The clean checkout kept for the repository of a working copy, if there is one. */
  cleanCheckout: (work: string) => Promise<string | null>;
  trashDir: string;
  deleteInBackground: (dir: string) => void;
  now: () => number;
  holders?: (folders: readonly string[]) => Promise<HoldersReading>;
};

export class RestingTaskFiles {
  /** The `lastWorked` each task was freed at: a task that has not worked since has nothing new. */
  private readonly freed = new Map<string, number>();
  /** When a pass last took each task. */
  private readonly taken = new Map<string, number>();
  private running: Promise<void> | undefined;

  constructor(private readonly options: RestingTaskFilesOptions) {}

  /** One pass; a pass already running answers for both. Never throws. */
  sweep(): Promise<void> {
    this.running ??= this.pass()
      .catch((caught: unknown) => {
        console.warn("[resting-files] a pass failed:", caught);
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async pass(): Promise<void> {
    const tasks = await this.options.tasks();
    const open = new Set(tasks.map((task) => task.id));
    for (const known of [this.freed, this.taken])
      for (const id of known.keys()) if (!open.has(id)) known.delete(id);
    const now = this.options.now();
    const due = tasks
      .flatMap((task) => (task.lastWorked === null ? [] : [{ ...task, since: task.lastWorked }]))
      .filter(({ id, since }) => now - since >= REST_MS && this.freed.get(id) !== since)
      // A task a program holds for days stays due: taken first each time, ten of them would keep every other one waiting.
      .sort(
        (a, b) => (this.taken.get(a.id) ?? 0) - (this.taken.get(b.id) ?? 0) || a.since - b.since,
      )
      .slice(0, TASKS_PER_PASS);
    const clean = new Map<string, Promise<CleanFiles>>();
    for (const task of due) {
      this.taken.set(task.id, now);
      const freed = await this.free(task, clean).catch((caught: unknown) => {
        console.warn(`[resting-files] ${task.id} could not be freed:`, caught);
        return false;
      });
      if (freed) this.freed.set(task.id, task.since);
    }
  }

  /** Frees one task's files; false when something holds them, so the next pass tries again. */
  private async free(task: RestingTask, clean: Map<string, Promise<CleanFiles>>): Promise<boolean> {
    const atRest = () => !this.options.working(task.id);
    const folders: string[] = [];
    for (const dir of [task.work, task.temp]) {
      if (dir && (await lstat(dir).catch(() => null))?.isDirectory()) folders.push(dir);
    }
    if (folders.length === 0) return true;
    if (!atRest()) return false;
    // The app's own children count too: a job or a client of this task may still read there.
    const reading = await (
      this.options.holders ?? ((dirs) => findFolderHolders(dirs, { protectDescendants: false }))
    )(folders);
    if (reading.status !== "checked" || reading.holders.length > 0) return false;

    const { trashDir } = this.options;
    const platform = hostPlatform();
    const checkout = task.work ? await this.options.cleanCheckout(task.work) : null;
    let caches = 0;
    let shared = 0;
    for (const dir of folders) {
      const marked = await markedCaches(dir, platform);
      for (const cache of marked) {
        if (!atRest()) return false;
        await mkdir(trashDir, { recursive: true });
        const aside = join(trashDir, `${task.id}-cache-${randomUUID().slice(0, 8)}`);
        // One rename: a task that wakes meanwhile finds the cache whole or gone.
        const moved = await rename(cache, aside).then(
          () => true,
          () => false,
        );
        if (!moved) continue;
        this.options.deleteInBackground(aside);
        caches++;
      }
      if (!checkout) continue;
      const files = clean.get(checkout) ?? cleanFiles(checkout);
      clean.set(checkout, files);
      shared += await shareFiles(dir, await files, {
        scratch: join(trashDir, `${task.id}-share-${randomUUID().slice(0, 8)}`),
        goOn: atRest,
      });
    }
    if (caches > 0 || shared > 0) {
      console.info(
        `[resting-files] ${task.id}: ${caches} marked caches cleared, ${shared} bytes shared again`,
      );
    }
    return atRest();
  }
}
