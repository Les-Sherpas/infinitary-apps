import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

/** Beside the home's own line files (`holds.json`), in its `load` folder. */
export const SCHEDULER_FILE = "scheduler.json";

/** The first mate's own computer, which has no device id on its own list. */
export const SCHEDULER_HOME = "home";

const schedulerFileSchema = z.strictObject({
  version: z.literal(1),
  /** Each computer whose switch is set, by device id or `SCHEDULER_HOME`. */
  on: z.record(z.string().min(1), z.boolean()),
  /**
   * Computers that ran work before this version, whose line this home has not
   * read yet: each keeps its line on until its first answer decides.
   */
  undecided: z.array(z.string().min(1)),
});
type SchedulerFile = z.infer<typeof schedulerFileSchema>;

/**
 * The System resource scheduler switch of each computer that runs work
 * (docs/heavy-runs.md, "When the scheduler is off"), kept on the first mate's
 * computer and set only by the captain's click. Off when never set.
 *
 * The update rule (the captain's off-unless-busy answer): the first open
 * without the file is this version's first, so the home's own switch stays on,
 * recorded, when its line holds a run then, and every computer that already
 * ran work keeps its line until the first line answer this home hears from it
 * decides the same way. A fresh install has no runs and no computers, so
 * everything reads off.
 */
export class SchedulerSwitches {
  private file: SchedulerFile;
  /** That could not be read: every line stays on, nothing is written and nothing turns. */
  private readonly unreadable: boolean;

  constructor(
    private readonly options: {
      path: string;
      /** Whether the home's own line holds a run or a kept restart place, read at this open. */
      homeBusy: () => boolean;
      /** The computers on the list that run work, read at this open. */
      computers: () => string[];
    },
  ) {
    let read: SchedulerFile | undefined;
    let unreadable = false;
    try {
      read = schedulerFileSchema.parse(JSON.parse(readFileSync(options.path, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") unreadable = true;
    }
    this.unreadable = unreadable;
    if (read) {
      this.file = read;
      return;
    }
    this.file = {
      version: 1,
      on: options.homeBusy() ? { [SCHEDULER_HOME]: true } : {},
      undecided: [...new Set(options.computers())],
    };
    if (!unreadable) this.save();
  }

  /** Whether the computer's line is on: `null` is the first mate's own computer. */
  isOn(computerId: string | null): boolean {
    const id = computerId ?? SCHEDULER_HOME;
    if (this.unreadable || this.file.undecided.includes(id)) return true;
    return this.file.on[id] === true;
  }

  /** Whether the computer's switch is still waiting for its first line answer (update rule). */
  undecided(computerId: string): boolean {
    return !this.unreadable && this.file.undecided.includes(computerId);
  }

  /**
   * The first line answer from a computer that ran work before this version:
   * its switch stays on, recorded, when that line lists a run, and reads off
   * otherwise. Later answers change nothing.
   */
  heard(computerId: string, holdsRun: boolean): boolean {
    if (!this.undecided(computerId)) return false;
    const on = { ...this.file.on };
    if (holdsRun) on[computerId] = true;
    this.file = {
      ...this.file,
      on,
      undecided: this.file.undecided.filter((id) => id !== computerId),
    };
    this.save();
    return true;
  }

  /** The captain's click; false when the file could not be read, so nothing turns. */
  set(computerId: string | null, on: boolean): boolean {
    if (this.unreadable) return false;
    const id = computerId ?? SCHEDULER_HOME;
    this.file = {
      ...this.file,
      on: { ...this.file.on, [id]: on },
      undecided: this.file.undecided.filter((each) => each !== id),
    };
    this.save();
    return true;
  }

  /**
   * Whether a task on the computer gets the load command. A computer older than
   * the switch never hears it and keeps its line, so it gets the command only
   * while its switch is on; one that hears it gets the command for cancel either way.
   */
  grantsLoad(computerId: string, hearsSwitch: boolean): boolean {
    return hearsSwitch || this.isOn(computerId);
  }

  canTurn(): boolean {
    return !this.unreadable;
  }

  private save(): void {
    mkdirSync(dirname(this.options.path), { recursive: true });
    const temp = `${this.options.path}.tmp`;
    writeFileSync(temp, `${JSON.stringify(this.file, null, 2)}\n`);
    renameSync(temp, this.options.path);
  }
}
