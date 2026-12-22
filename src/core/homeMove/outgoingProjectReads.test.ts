import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { movedProjectSchema } from "@shared/homeMove";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { placeMovedPushes, setManagedOriginPush } from "../workspace/git";
import { readRemotes } from "./outgoingProjectReads";

// Real git, at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" }).toString();

describe("the remotes a move carries", () => {
  // A move that read `git remote get-url` carried the rewritten https address,
  // so the new home asked to change a project saved with its SSH address.
  it("carries each remote's saved address, not the one an insteadOf rule rewrites it to", async () => {
    const repo = join(scratchDir("infinitary-move-remotes-"), "infra");
    execFileSync("git", ["init", "--initial-branch=main", repo], { stdio: "pipe" });
    run(repo, "config", "url.https://github.com/.insteadOf", "git@github.com:");
    run(repo, "remote", "add", "origin", "git@github.com:o/infra.git");
    run(repo, "remote", "add", "upstream", "git@github.com:acme/infra.git");

    expect(await readRemotes(repo)).toEqual([
      { name: "origin", url: "git@github.com:o/infra.git" },
      { name: "upstream", url: "git@github.com:acme/infra.git" },
    ]);
  });
});

/**
 * INF-16265. One rule, checked across seeded cases so every run tries the
 * same ones: a moved project folder's config, once the move's list of files
 * carried it and the new clone took it, holds each remote's `pushurl` lines
 * and the contribution push the app set, with the lines it replaced, exactly
 * as the old folder's did, so it pushes where it pushed there.
 * Git itself reads both folders; the generator makes no expected answer.
 */
const SEED = 0x16265;
const CASES = 40;
/** Cases under way at once: each waits on git, one process at a time. */
const AT_ONCE = 4;
const REMOTE_NAMES = ["origin", "upstream", "fork", "infinitary-inf/fix-footer-a1b2"] as const;
/** Push addresses as people save them, and the characters git's config quoting must keep. */
const ADDRESSES = [
  (repo: string) => `https://example.com/sam/${repo}.git`,
  (repo: string) => `git@example.com:sam/${repo}.git`,
  (repo: string) => `ssh://git@example.com:2222/sam/${repo}.git`,
  (repo: string) => `https://x-access-token:example-token@example.com/sam/${repo}.git`,
  (repo: string) => `/Users/sam/My Projects/${repo}.git`,
  (repo: string) => `C:\\Users\\sam\\repos\\${repo}.git`,
  (repo: string) => `/srv/git/team "a"/${repo}#1;v2.git`,
  // An empty line, which a recent git reads as forgetting the lines before it.
  () => "",
] as const;

/** Where each remote of a folder pushes, as git reads the folder's own config. */
function pushesOf(repo: string): Record<string, string[]> {
  const read = (key: string) => {
    try {
      return run(repo, "config", "--local", "--null", "--get-all", key).split("\0").slice(0, -1);
    } catch {
      return [];
    }
  };
  const kept: Record<string, string[]> = {
    "infinitary.contributionPush": read("infinitary.contributionPush"),
    "infinitary.contributionPushPrevious": read("infinitary.contributionPushPrevious"),
  };
  for (const name of run(repo, "remote").split("\n").filter(Boolean))
    kept[`remote.${name}.pushurl`] = read(`remote.${name}.pushurl`);
  return kept;
}

describe("the push addresses a move carries", () => {
  it(`land in the new clone's config as the old folder kept them, over ${CASES} seeded folders`, async () => {
    const next = seededRandom(SEED);
    const root = scratchDir("infinitary-move-pushes-");
    const cases = Array.from({ length: CASES }, (_, index) => {
      const remotes = REMOTE_NAMES.filter(() => next() < 0.6);
      return {
        index,
        remotes: remotes.map((name) => ({
          name,
          url: `https://example.com/acme/site-${index}.git`,
          pushUrls: Array.from({ length: Math.floor(next() * 4) }, () =>
            pickFrom(next, ADDRESSES)(`site-${index}`),
          ),
        })),
        managed:
          remotes.includes("origin") && next() < 0.6
            ? pickFrom(next, ADDRESSES.slice(0, -1))(`site-${index}-fork`)
            : null,
      };
    });
    const wrong: {
      index: number;
      old: Record<string, string[]>;
      landed: Record<string, string[]>;
    }[] = [];
    const check = async ({ index, remotes, managed }: (typeof cases)[number]) => {
      const old = join(root, `old-${index}`);
      const landed = join(root, `landed-${index}`);
      for (const dir of [old, landed]) {
        mkdirSync(dir);
        run(dir, "init", "-q");
      }
      for (const remote of remotes) {
        run(old, "remote", "add", remote.name, remote.url);
        for (const push of remote.pushUrls)
          run(old, "config", "--add", `remote.${remote.name}.pushurl`, push);
      }
      if (managed) await setManagedOriginPush(old, managed);
      // As the manifest crosses: JSON, read back through its schema.
      const crossed = movedProjectSchema.parse(
        JSON.parse(
          JSON.stringify({ id: `r${index}`, path: old, remotes: (await readRemotes(old)) ?? [] }),
        ),
      ).remotes;
      // As the arrive adds each remote before it places the pushes.
      for (const remote of crossed) run(landed, "remote", "add", remote.name, remote.url);
      await placeMovedPushes(landed, crossed);
      const before = pushesOf(old);
      const after = pushesOf(landed);
      if (JSON.stringify(before) !== JSON.stringify(after))
        wrong.push({ index, old: before, landed: after });
    };
    for (let at = 0; at < cases.length; at += AT_ONCE)
      await Promise.all(cases.slice(at, at + AT_ONCE).map(check));

    expect(wrong).toEqual([]);
    // Five times the fastest measured run on a Mac (7.0 s), rounded up to a whole 5 s.
  }, 35_000);
});
