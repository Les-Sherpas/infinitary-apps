/**
 * A long session read ahead of the read that needs it (INF-17250): a task's
 * close keeps where its time went inside its own write, and reading its
 * crewmate's sessions whole there held the main thread for as long as they
 * are. The read ahead takes the same lines in a slice at a time.
 */
import { appendFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SessionFollower } from "./sessionReader";

const SLICE = 512 * 1024;
const T0 = Date.parse("2026-12-01T17:00:00.000Z");

type Line = Record<string, unknown>;

const text = (lines: readonly Line[]) =>
  `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;

const header = (id: string): Line => ({ type: "session", version: 3, id, cwd: "/work/harbour" });

/** A sounding of the harbour, `bytes` long and never plain ASCII, so a slice can cut a character. */
const sounding = (index: number, bytes: number): Line => ({
  type: "message",
  timestamp: new Date(T0 + index * 1000).toISOString(),
  message: {
    role: index % 2 === 0 ? "user" : "assistant",
    content: [{ type: "text", text: `${index} ${"≈".repeat(Math.ceil(bytes / 3))}` }],
  },
});

const soundings = (count: number, bytes: number, from = 0) =>
  Array.from({ length: count }, (_, index) => sounding(from + index, bytes));

function session(name: string, lines: readonly Line[]): string {
  const path = join(scratchDir("infinitary-read-ahead-"), `${name}.jsonl`);
  writeFileSync(path, text([header(name), ...lines]));
  return path;
}

/** What a follower that never read ahead answers for the same file. */
const wholeRead = (path: string) => new SessionFollower(path).read().entries;

describe("a session read ahead of the read that needs it", () => {
  it("leaves the next read what one whole read answers, and nothing more to take in", async () => {
    const path = session("harbour", soundings(200, 12_000));
    const follower = new SessionFollower(path);
    await follower.readAhead();
    const first = follower.read();
    expect(first.entries).toHaveLength(201);
    expect(first.entries).toEqual(wholeRead(path));
    await follower.readAhead();
    expect(follower.read().generation).toBe(first.generation);
  });

  it("lets other work run between slices", async () => {
    const path = session("harbour", soundings(300, 12_000));
    const follower = new SessionFollower(path);
    let turns = 0;
    let reading = true;
    const turn = () => {
      if (!reading) return;
      turns += 1;
      setImmediate(turn);
    };
    setImmediate(turn);
    await follower.readAhead();
    reading = false;
    // 3.6 MB is over seven slices, each waiting for its own bytes.
    expect(turns).toBeGreaterThanOrEqual(7);
  });

  it("reads a line longer than a slice whole, and leaves a torn last line", async () => {
    const path = session("harbour", [
      sounding(0, 400),
      sounding(1, SLICE * 3),
      ...soundings(3, 400, 2),
    ]);
    appendFileSync(path, '{"type":"message","timestamp":"2026-12-01T18');
    const follower = new SessionFollower(path);
    await follower.readAhead();
    const torn = follower.read();
    expect(torn.entries).toHaveLength(6);
    expect(torn.entries).toEqual(wholeRead(path));
    appendFileSync(path, ':00:00.000Z","message":{"role":"assistant","content":[]}}\n');
    expect(follower.read().entries).toHaveLength(7);
    expect(follower.read().entries).toEqual(wholeRead(path));
  });

  it("takes no line in twice when a read comes meanwhile", async () => {
    const path = session("harbour", soundings(200, 12_000));
    const follower = new SessionFollower(path);
    const ahead = follower.readAhead();
    for (let index = 0; index < 3; index += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      appendFileSync(path, text([sounding(200 + index, 400)]));
      expect(follower.read().entries).toHaveLength(202 + index);
    }
    await ahead;
    expect(follower.read().entries).toEqual(wholeRead(path));
  });

  it("follows the file that took its place when a read found it meanwhile", async () => {
    const path = session("harbour", soundings(300, 12_000));
    const next = session("next", soundings(4, 400));
    const follower = new SessionFollower(path);
    const ahead = follower.readAhead();
    await new Promise((resolve) => setImmediate(resolve));
    renameSync(next, path);
    expect(follower.read().entries).toHaveLength(5);
    await ahead;
    expect(follower.read().entries).toEqual(wholeRead(path));
  });

  it("leaves a file that is not there to the read", async () => {
    const path = join(scratchDir("infinitary-read-ahead-"), "gone.jsonl");
    const follower = new SessionFollower(path);
    await expect(follower.readAhead()).resolves.toBeUndefined();
    expect(follower.read()).toMatchObject({ entries: [], file: null });
  });
});
