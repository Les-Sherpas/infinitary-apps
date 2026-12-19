import { DISK_BRAKE_FLOOR_BYTES } from "./diskBrakeWindow";
import type { VolumeRead } from "./diskVolumes";

/**
 * How long a disk reading holds new runs. The home reads disk facts at least every five
 * seconds and a full reading carries them when ready, so a reading this old has missed
 * many; an older one is unknown and holds nothing, so a computer whose disk cannot be
 * read keeps starting runs as it did before the disk hold.
 */
export const LINE_DISK_MAX_AGE_MS = 60_000;

/**
 * The free space a computer's heavy-run line holds new runs by (docs/heavy-runs.md,
 * "A disk filling"): each read volume's free bytes, the tasks whose working copy it
 * holds (or whose task folder, for a task with no working copy listed), and which of the
 * app's own areas it holds, which stand for a task the reading lists nowhere yet, such as
 * one whose folders are still being placed.
 */
export type LineDisk = {
  volumes: { freeBytes: number; work: boolean; taskArea?: boolean; tasks: string[] }[];
};

export function lineDiskOf(read: VolumeRead): LineDisk {
  const placed = read.placed ?? [];
  const withCopy = new Set(
    placed.flatMap(({ location }) =>
      location.kind === "task-root" && location.root === "working-copy" ? [location.taskId] : [],
    ),
  );
  return {
    volumes: read.volumes.map((volume) => {
      const here = placed.filter((entry) => entry.mountIdentity === volume.mountIdentity);
      const tasks = new Set<string>();
      for (const { location } of here) {
        if (location.kind !== "task-root") continue;
        if (location.root === "working-copy") tasks.add(location.taskId);
        else if (location.root === "task" && !withCopy.has(location.taskId))
          tasks.add(location.taskId);
      }
      return {
        freeBytes: volume.freeBytes,
        work: here.some(({ location }) => location.kind === "work-area"),
        taskArea: here.some(({ location }) => location.kind === "task-area"),
        tasks: [...tasks],
      };
    }),
  };
}

/**
 * The free bytes of the volume holding the task's work, else the work area's, else the
 * task area's, else the app's own data's; none when no volume was read.
 */
export function lineDiskFree(disk: LineDisk, taskId: string): number | undefined {
  return (
    disk.volumes.find((volume) => volume.tasks.includes(taskId)) ??
    disk.volumes.find((volume) => volume.work) ??
    disk.volumes.find((volume) => volume.taskArea) ??
    disk.volumes[0]
  )?.freeBytes;
}

/**
 * The heavy-run line's newest disk reading (`LoadLine.observeDisk`): while the volume
 * holding a task's work reads under the disk floor (`DISK_BRAKE_FLOOR_BYTES`, the
 * captain's 10 GiB pause floor), none of that task's waiting runs starts.
 */
export class DiskHold {
  private latest: { reading: LineDisk; at: number } | undefined;

  observe(reading: LineDisk, at: number): void {
    this.latest = { reading, at };
  }

  /** The free bytes of the task's disk when a fresh reading puts it under the floor. */
  short(taskId: string, now: number): number | undefined {
    if (!this.latest) return undefined;
    const age = now - this.latest.at;
    if (age < 0 || age > LINE_DISK_MAX_AGE_MS) return undefined;
    const free = lineDiskFree(this.latest.reading, taskId);
    return free !== undefined && free < DISK_BRAKE_FLOOR_BYTES ? free : undefined;
  }
}
