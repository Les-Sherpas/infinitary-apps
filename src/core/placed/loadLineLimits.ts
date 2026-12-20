import type { LoadDemand, LoadRun, LoadSnapshot } from "@shared/load";
import type { JobStop } from "../jobs/jobManager";
import type { LoadCancel, LoadPeak, LoadReceipt } from "./loadRunCalls";

// i18n-exempt: a refusal the crewmate's command reads, served to a model in English
export const MOVING_KEEPS_PLACE =
  "It keeps its place in line until the move ends, and you will be woken then.";
/** What a run that leaves for its task's move prints through its wrapper; the crewmate reads it. */
// i18n-exempt: a refusal the crewmate's command reads, served to a model in English
export const MOVING_REFUSAL = `This task is moving to another computer, so this run left the line before it started; nothing ran. ${MOVING_KEEPS_PLACE} End this turn; once woken, run the same command with the same processors and memory, and it rejoins at its place on the computer where the task continues.`;
/**
 * How long a run that fits may start ahead of a bigger run first in line,
 * counted from when that run became first (INF-9271, the captain's 5 minutes).
 * After it nothing passes. Only a run of the first run's own priority whose
 * task holds no more passes it (INF-10591, the captain's "only runs of its own
 * priority pass it"; INF-11418); a first run that a run ranking before it put
 * back, more urgent or of a task holding less, keeps the window time it used.
 * In memory only: a restart never restarts a window.
 */
export const PASSING_WINDOW_MS = 5 * 60_000;
/**
 * How long a waiting run whose wrapper or caller ended while the app ran keeps
 * its place, so the same task asking again with the same declaration rejoins
 * where it was, such as after its shell's time limit stopped the wait. In
 * memory only; a run an app restart ended keeps a saved place (`RestartPlaces`).
 */
export const KEPT_PLACE_MS = 2 * 60_000;
/**
 * How long a place given back after its task's move ended waits for the task's
 * claim (docs/heavy-runs.md, "A task that moves"). The crewmate is woken as the
 * move ends and asks again in its next turn, which may first wait for its
 * conversation to open and its dependencies to install on another computer.
 * In memory only.
 */
export const MOVED_PLACE_MS = 30 * 60_000;
/**
 * How long the line keeps a waiting run's repeated claim before answering it
 * unchanged (INF-8835). Waiting runs asked every two seconds, and each answer
 * cost a command process and a process listing: 34 waiting runs spent about
 * four processors, which the measured room then lacked. A held claim answers
 * as soon as its run starts, leaves, or moves in the line. It stays under the
 * channel's one-minute bound and the launcher's two-minute transport bound.
 */
export const CLAIM_HOLD_MS = 30_000;
/**
 * How long an admission no verified claim has collected counts as running.
 * Admission saves `running` before any wrapper hears it, and a wrapper that
 * never asks again, such as one behind a command channel that stopped
 * answering, would otherwise reserve its declaration for as long as its group
 * lives (INF-9225: four processors for 55 minutes). A working wrapper collects
 * within one claim: it asks every two seconds, and a claim ends within the
 * channel's one-minute bound. In memory only.
 */
export const UNCOLLECTED_MS = 2 * 60_000;
/**
 * How long a run that left the line keeps its measured peak for its wrapper
 * to read (`peak`), which asks as soon as its program ends. In memory only.
 */
export const ENDED_KEPT_MS = 2 * 60_000;

/** One journal line: what the line did, to which run, and what it compared against. */
export type LoadJournalEntry = {
  at: string;
  event: "wait" | "admit" | "blocked" | "exited" | "lapse" | "release" | "refuse" | "unread";
  taskId: string;
  hold?: string;
  demand?: LoadDemand;
  /** What the line had left to give when it compared, or null without a fresh normal reading. */
  capacity?: LoadDemand | null;
  /** installed: judged against installed memory with nothing running; override: a recorded override passed it. */
  basis?: "capacity" | "installed" | "override";
  /** Blocked front's passing rule: window while smaller runs may pass (PASSING_WINDOW_MS), closed after it. */
  passing?: "window" | "closed";
  pressure?: string;
  /** A run held because its task's disk read this many free bytes, under the floor. */
  diskFreeBytes?: number;
  running?: number;
  ahead?: number;
  /** The run's task priority when it is not normal (2): 0 urgent, 1 high, 3 low. */
  priority?: number;
  /** A passing admission: the hold first in line that it started ahead of. */
  passed?: string;
  residentBytes?: number;
  /** A running hold's highest summed resident memory over the readings that measured it. */
  peakBytes?: number;
  /** How many readings measured the running hold; 0 when the run ended before the first. */
  readings?: number;
  /** The app restarted while the hold ran, so its peak and readings count only readings since. */
  countedSinceRestart?: true;
  why?: string;
};

/**
 * `caller` is the wrapper's own caller where the system cannot say who
 * started the leader: on Windows the leader's parent reads as none, so the
 * wrapper names the outer program it was started by (docs/heavy-runs.md, "On Windows").
 */
export type LoadClaim = { pid: number; demand: LoadDemand; parent?: string; caller?: number };
/**
 * A claim's answer: its run, or, when the process table could not be read
 * and the caller holds no verified place, a wait with no hold that the
 * wrapper answers by asking again (INF-3192). It grants nothing.
 */
export type LoadClaimAnswer =
  | (LoadRun & { large?: LoadLarge })
  | { id?: undefined; state: "waiting"; ahead: number; reason: "unavailable" };
/**
 * A waiting run whose ask is more than half of what this computer gives one
 * run with nothing else running (INF-10863): that room, for each amount the
 * ask takes over half of. Such a run starts only when the line is nearly
 * empty, and once its passing window ends nothing starts behind it, so its
 * wrapper warns the caller, who alone knows whether the run can use less.
 */
export type LoadLarge = { cpu?: number; memoryBytes?: number };
/**
 * What lets the line keep a repeated claim until its run changes: `signal`
 * ends the wait early, answering what the claim first found, and
 * `permitted` says whether the task still has its command once the wait ends.
 */
export type ClaimHold = { signal?: AbortSignal; permitted?: () => boolean };
/** A task's own run as its shell finds it: its hold, state and group leader's process number. */
export type LoadGroup = { id: string; state: "waiting" | "running"; pid: number };
export type TaskLoad = {
  receipt: (input: LoadReceipt, permitted?: () => boolean) => Promise<void>;
  claim: (input: LoadClaim, hold?: ClaimHold) => Promise<LoadClaimAnswer>;
  read: () => LoadSnapshot;
  groups: () => LoadGroup[];
  cancel: (hold: string) => Promise<LoadCancel>;
  /** The peak of this task's run whose recorded caller is this live process. */
  peak: (caller: number) => Promise<LoadPeak>;
  /**
   * Stops one of this task's own background jobs by its id
   * (`JobManager.stopOwned`), on the computer whose shell runs it; none
   * when the job is another task's or has ended. Absent where no job
   * manager runs this task's shell.
   */
  stopJob?: (jobId: string) => Promise<JobStop | undefined>;
};
