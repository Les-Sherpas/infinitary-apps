/**
 * What one tag look asks of git and of worker threads (docs/task-record.md,
 * "A tag wait"). The freeze recorder on a Mac with 156 open tag waits and
 * 197 tags (INF-15439) found every look starting a git and a thread for
 * each wait in one turn, and the first look after a start asking git about
 * each tag in turn: 23,602 processes and five seconds of stalls. Each case
 * builds real git in scratch folders and counts the processes the reader
 * starts.
 */

import { execFileSync } from "node:child_process";
import diagnostics from "node:diagnostics_channel";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { TagReader } from "./tagReader";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Each git process the product starts is counted by its command, and still run.
vi.mock("./git", async (importOriginal) => {
  const real = await importOriginal<typeof import("./git")>();
  return { ...real, git: vi.fn(real.git) };
});
const { git: productGit } = await import("./git");
const commands = () => vi.mocked(productGit).mock.calls.map(([, args]) => args[0]);

const IDENTITY = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
const run = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...IDENTITY, ...args], { encoding: "utf8" }).trim();

const oneFetchAtATime = {
  oneFetchAtATime: async (_repo: string, fetch: () => Promise<unknown>) => {
    await fetch();
  },
};

/**
 * A project as the app holds it: origin with `tags` alpha tags, one per
 * commit after the merge `change`, then a commit `untagged` no tag holds,
 * and the app's folder cloned with --no-tags.
 */
function project(tags: number) {
  const origin = scratchDir("infinitary-tag-reader-origin-");
  run(origin, "init", "--quiet", "--bare", "--initial-branch=main");
  const upstream = scratchDir("infinitary-tag-reader-upstream-");
  run(upstream, "init", "--quiet", "--initial-branch=main");
  run(upstream, "remote", "add", "origin", origin);
  run(upstream, "commit", "--quiet", "--allow-empty", "-m", "start");
  run(upstream, "commit", "--quiet", "--allow-empty", "-m", "the change");
  const change = run(upstream, "rev-parse", "HEAD");
  for (let n = 1; n <= tags; n++) {
    run(upstream, "commit", "--quiet", "--allow-empty", "-m", `release ${n}`);
    run(upstream, "tag", `v1.0.0-alpha.${n}`);
  }
  run(upstream, "commit", "--quiet", "--allow-empty", "-m", "work no tag holds yet");
  const untagged = run(upstream, "rev-parse", "HEAD");
  run(upstream, "push", "--quiet", "origin", "main", "--tags");
  const folder = scratchDir("infinitary-tag-reader-folder-");
  execFileSync("git", ["clone", "--quiet", "--no-tags", origin, folder]);
  const tag = (name: string) => {
    run(upstream, "commit", "--quiet", "--allow-empty", "-m", name);
    run(upstream, "tag", name);
    run(upstream, "push", "--quiet", "origin", "main", name);
  };
  return { folder, change, untagged, tag };
}

describe("a tag look", () => {
  it("asks git once for a merge it meets, not once for each tag", async () => {
    const { folder, untagged } = project(6);
    const before = commands().length;

    expect(
      await new TagReader(oneFetchAtATime).firstHolding(folder, [untagged], "^v"),
    ).toBeUndefined();
    const asked = commands().slice(before);
    expect(asked.filter((command) => command === "rev-list")).toHaveLength(1);
    expect(asked).not.toContain("merge-base");
  });

  it("asks git nothing more for a wait it answered while origin lists the same tags", async () => {
    const { folder, change } = project(3);
    const reader = new TagReader(oneFetchAtATime);
    expect(await reader.firstHolding(folder, [change], "^v")).toBe("v1.0.0-alpha.1");

    const before = commands().length;
    expect(await reader.firstHolding(folder, [change], "^v")).toBe("v1.0.0-alpha.1");
    // Only the listing of origin's tags, which every look makes.
    expect(commands().slice(before)).toEqual(["remote", "ls-remote"]);
  });

  it("works the answer out again once a tag came, so a new tag that holds the merge is found", async () => {
    const { folder, change, tag } = project(0);
    const reader = new TagReader(oneFetchAtATime);
    expect(await reader.firstHolding(folder, [change], "^v")).toBeUndefined();
    expect(await reader.firstHolding(folder, [change], "^v")).toBeUndefined();

    tag("v1.0.0");
    expect(await reader.firstHolding(folder, [change], "^v")).toBe("v1.0.0");
  });

  it("matches an expression over one listing on one thread for every wait reading it", async () => {
    const { folder, change } = project(2);
    const reader = new TagReader(oneFetchAtATime);
    let threads = 0;
    const counted = () => threads++;
    diagnostics.subscribe("worker_threads", counted);
    try {
      const answers = await Promise.all([
        reader.firstHolding(folder, [change], "^v"),
        reader.firstHolding(folder, [change, change], "^v"),
        reader.firstHolding(folder, [change], "alpha\\.2$"),
      ]);
      expect(answers).toEqual(["v1.0.0-alpha.1", "v1.0.0-alpha.1", "v1.0.0-alpha.2"]);
    } finally {
      diagnostics.unsubscribe("worker_threads", counted);
    }
    expect(threads).toBe(2);
  });
});
