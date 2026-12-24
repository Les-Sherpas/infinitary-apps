import type { BigIntStats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { lstat, mkdir, open, readdir, rename, rm, rmdir } from "../plainFs";
import { cloneEntry, copyMetadata, swapEntries, unsharedBytes } from "./macFiles";

/**
 * Gives a resting task's files back the blocks they share with a clean
 * checkout of their repository (`WorktreeSeeds`). A copy starts out sharing
 * them, but a branch switch, a rebase or a second checkout writes whole
 * files again. Each file whose bytes are the clean checkout's trades places
 * with a clone of it, so what a reader finds at its path never changes.
 * Macs only: elsewhere no clean checkout is kept (./worktreeSeeds.ts).
 */

/** A smaller file frees too little for its reads. */
const MIN_BYTES = 16 * 1024;
const CHUNK = 1024 * 1024;
const FILES_PER_BATCH = 200;
/**
 * How long a file that left its path is kept: a program that opened it just
 * before the trade still writes there, and such a write is put back.
 */
const SETTLE_MS = 1000;

/** The clean checkout's files by size and name, each a set of paths to try. */
export type CleanFiles = ReadonlyMap<string, readonly string[]>;

const keyOf = (size: bigint, file: string) => `${size}/${basename(file)}`;

/** Every plain file of at least `MIN_BYTES` under `dir`, outside git's own folders and installed packages. */
async function* plainFiles(dir: string): AsyncGenerator<{ file: string; stat: BigIntStats }> {
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== ".git" && entry.name !== "node_modules") yield* plainFiles(path);
    } else if (entry.isFile()) {
      const stat = await lstat(path, { bigint: true }).catch(() => null);
      // A file with a second name keeps its blocks for that name anyway.
      if (stat?.isFile() && stat.nlink === 1n && stat.size >= MIN_BYTES) yield { file: path, stat };
    }
  }
}

export async function cleanFiles(seed: string): Promise<CleanFiles> {
  const files = new Map<string, string[]>();
  for await (const { file, stat } of plainFiles(seed)) {
    const key = keyOf(stat.size, file);
    files.set(key, [...(files.get(key) ?? []), file]);
  }
  return files;
}

async function sameBytes(one: string, other: string): Promise<boolean> {
  const first = await open(one, "r");
  try {
    const second = await open(other, "r");
    try {
      const a = Buffer.alloc(CHUNK);
      const b = Buffer.alloc(CHUNK);
      for (;;) {
        const { bytesRead } = await first.read(a, 0, CHUNK, null);
        // Read whole chunks: a short read of the second file would look like a difference.
        let filled = 0;
        while (filled < bytesRead) {
          const next = await second.read(b, filled, bytesRead - filled, null);
          if (next.bytesRead === 0) return false;
          filled += next.bytesRead;
        }
        if (bytesRead === 0) return (await second.read(b, 0, 1, null)).bytesRead === 0;
        if (!a.subarray(0, bytesRead).equals(b.subarray(0, bytesRead))) return false;
      }
    } finally {
      await second.close();
    }
  } finally {
    await first.close();
  }
}

const unchanged = (before: BigIntStats, now: BigIntStats | null): boolean =>
  now !== null &&
  now.ino === before.ino &&
  now.size === before.size &&
  now.mtimeNs === before.mtimeNs;

type Traded = { file: string; aside: string; before: BigIntStats; clone: BigIntStats };

/** Deletes a file that left its path, unless it was written since: then it goes back. */
async function settleOne({ file, aside, before, clone }: Traded): Promise<void> {
  if (!unchanged(before, await lstat(aside, { bigint: true }).catch(() => null))) {
    if (unchanged(clone, await lstat(file, { bigint: true }).catch(() => null)))
      swapEntries(aside, file);
    // Both were written: neither is dropped.
    else await rename(aside, join(dirname(file), `${basename(file)}.${before.ino}`));
  }
  await rm(aside, { force: true });
}

async function settle(traded: readonly Traded[]): Promise<void> {
  if (traded.length === 0) return;
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  for (const each of traded) {
    // One that cannot go back, such as when its folder was deleted meanwhile, stays aside and the others still go back.
    await settleOne(each).catch((caught: unknown) => {
      console.warn(`[resting-files] ${each.file} stays at ${each.aside}:`, caught);
    });
  }
}

export type ShareOptions = {
  /** An empty folder on the same volume, for clones on their way in and files on their way out. */
  scratch: string;
  /** Asked before each file; false ends the pass. */
  goOn: () => boolean;
};

/** Shares every file under `dir` that has a clean twin, and answers the bytes that frees. */
export async function shareFiles(
  dir: string,
  clean: CleanFiles,
  { scratch, goOn }: ShareOptions,
): Promise<number> {
  await mkdir(scratch, { recursive: true });
  let freed = 0;
  let count = 0;
  let traded: Traded[] = [];
  try {
    for await (const { file, stat: before } of plainFiles(dir)) {
      if (!goOn()) break;
      const twins = clean.get(keyOf(before.size, file)) ?? [];
      if (twins.length === 0) continue;
      const own = unsharedBytes(file);
      if (own === 0) continue;
      for (const twin of twins) {
        const aside = join(scratch, String(count++));
        try {
          // Compared as a clone, so the clean checkout may move on meanwhile.
          await cloneEntry(twin, aside);
          if (!(await sameBytes(aside, file))) {
            await rm(aside, { force: true });
            continue;
          }
          copyMetadata(file, aside);
          const clone = await lstat(aside, { bigint: true });
          if (!unchanged(before, await lstat(file, { bigint: true })))
            throw new Error("it changed");
          swapEntries(aside, file);
          traded.push({ file, aside, before, clone });
          freed += own;
        } catch {
          // The file is as it was: a clone or a trade the disk refused changes nothing.
          await rm(aside, { force: true });
        }
        break;
      }
      if (traded.length < FILES_PER_BATCH) continue;
      const batch = traded;
      traded = [];
      await settle(batch);
    }
  } finally {
    await settle(traded);
    // Only when empty: what is still in it could not go back.
    await rmdir(scratch).catch(() => undefined);
  }
  return freed;
}
