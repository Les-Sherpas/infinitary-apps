import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Review records: what lets a fingerprint be a generated value that a batch
 * may write (docs/testing.md, "Review records and fingerprints"). A
 * fingerprint proves someone looked at a text's current wording, so a
 * generator may not simply recompute it. Each change that re-reads a text
 * adds a line to a file of its own naming the lines it re-read, and a
 * generator writes a new value only when every line that changed since the
 * change's base is named. Two changes to one text then add two files that
 * never clash, and the combined text's value is computed from both.
 */

/** One record: `reviewed <key> read=<fingerprint of the text read> lines=<marks of the lines re-read, or ->`. */
export type ReviewRecord = { key: string; read: string; lines: readonly string[] };

const RECORD_LINE = /^reviewed (.+) read=([0-9a-f]{16}) lines=(-|[0-9a-f,]+)$/;

export function textFingerprint(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** A mark for each line a change added to a text (`+`) or removed from it (`-`), blank lines aside. */
export function lineMarks(before: string, after: string): string[] {
  const left = new Map<string, number>();
  for (const line of before.split("\n")) left.set(line, (left.get(line) ?? 0) - 1);
  for (const line of after.split("\n")) left.set(line, (left.get(line) ?? 0) + 1);
  return [...left]
    .filter(([line, count]) => count !== 0 && line.trim() !== "")
    .map(([line, count]) => textFingerprint(`${count > 0 ? "+" : "-"}${line}`).slice(0, 8));
}

/**
 * Whether a text's current wording was read: every line changed since the base
 * is named by some record of it or, when none changed, some record read this
 * exact wording. A line edited after it was recorded has a mark no record
 * names, so it is not.
 */
export function reviewed(
  key: string,
  before: string,
  after: string,
  records: readonly ReviewRecord[],
): boolean {
  const mine = records.filter((record) => record.key === key);
  const marks = lineMarks(before, after);
  if (marks.length === 0) return mine.some((record) => record.read === textFingerprint(after));
  const named = new Set(mine.flatMap((record) => record.lines));
  return marks.every((mark) => named.has(mark));
}

/** The record line for a text read as `after`, naming what changed since `before`. */
export function recordLine(key: string, before: string, after: string): string {
  return `reviewed ${key} read=${textFingerprint(after)} lines=${lineMarks(before, after).join(",") || "-"}`;
}

export function parseRecords(lines: readonly string[]): ReviewRecord[] {
  return lines.flatMap((line) => {
    const match = RECORD_LINE.exec(line);
    if (!match) return [];
    const [, key = "", read = "", marks = "-"] = match;
    return [{ key, read, lines: marks === "-" ? [] : marks.split(",") }];
  });
}

export function git(root: string, args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function tried(root: string, args: string[]): string | undefined {
  try {
    return git(root, args).trim();
  } catch {
    return undefined;
  }
}

/**
 * The version this checkout's changes start at: where it left main, or for a
 * pull request's merge commit, which fetches no main, its base parent.
 * Undefined without that history, where nothing can be told reviewed.
 */
export function changeBase(root: string): string | undefined {
  return (
    tried(root, ["merge-base", "HEAD", "origin/main"]) ??
    (process.env.GITHUB_EVENT_NAME === "pull_request"
      ? tried(root, ["rev-parse", "--verify", "HEAD^1"])
      : undefined)
  );
}

/** A file's text at a version, empty when the version has no such file. */
export function textAt(root: string, version: string, path: string): string {
  return tried(root, ["cat-file", "-e", `${version}:${path}`]) === undefined
    ? ""
    : git(root, ["show", `${version}:${path}`]);
}

/**
 * The records the changes since `base` added under `folder`. A record counts
 * once per line a file gained, so main's older records never review a newer
 * change, and a branch name used again still adds its own.
 */
export function addedRecords(root: string, folder: string, base: string): ReviewRecord[] {
  const full = join(root, folder);
  if (!existsSync(full)) return [];
  const added: string[] = [];
  for (const name of readdirSync(full)) {
    const had = textAt(root, base, `${folder}/${name}`).split("\n");
    for (const line of readFileSync(join(full, name), "utf8").split("\n")) {
      const at = had.indexOf(line);
      if (at === -1) added.push(line);
      else had.splice(at, 1);
    }
  }
  return parseRecords(added);
}

/** This change's own record file name, from its branch, so two changes never write one file. */
export function recordName(root: string): string {
  const branch = tried(root, ["symbolic-ref", "--short", "-q", "HEAD"]) ?? `detached-${tried(root, ["rev-parse", "--short", "HEAD"])}`;
  return branch.replace(/[^A-Za-z0-9._-]+/g, "-");
}

/** Appends to this change's record file the words it does not hold yet. */
export function addToRecord(root: string, folder: string, extension: string, lines: readonly string[]): void {
  const path = join(root, folder, `${recordName(root)}${extension}`);
  const had = existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  const fresh = lines.filter((line) => !had.includes(line));
  if (fresh.length === 0) return;
  mkdirSync(join(root, folder), { recursive: true });
  appendFileSync(path, `${fresh.join("\n")}\n`);
}

/**
 * A generated JSON file's text. The blank lines keep two values off touching
 * lines, so two branches that changed neighbouring ones merge without a clash
 * before any batch writes the file again.
 */
export function generatedJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2).split("\n").join("\n\n")}\n`;
}
