import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * Playwright compiles each TypeScript file it loads and keeps the result in a
 * cache whose entries are named by each file's absolute path, so an entry
 * serves only the checkout it came from. Our patch to playwright keeps that
 * cache in the checkout's own node_modules/.cache/playwright-transform, which
 * goes with the checkout, rather than the shared temp folder, which grew by
 * every checkout's copy until the disk filled. Each case runs Playwright as a
 * person's shell does, with no PWTEST_CACHE_DIR, and a temp folder of its own
 * that must stay empty.
 */
// One Playwright runner and one worker per case, each compiling its files
// anew: Mac fastest 0.7 s, sized for the hosted Linux check's slower cores.
vi.setConfig({ testTimeout: 10_000 });

const repoRoot = join(import.meta.dirname, "..");
const fixture = join(import.meta.dirname, "fixtures", "transform-cache");
const checkoutCache = join(repoRoot, "node_modules", ".cache", "playwright-transform");

/** The cache files Playwright keeps for `file`, named by a hash of its path. */
function cached(file: string): string[] {
  const pathHash = createHash("sha1").update(file).digest("hex").slice(0, 10);
  const folder = join(checkoutCache, pathHash.slice(0, 2));
  try {
    return readdirSync(folder)
      .filter((name) => name.startsWith(`${pathHash}_`))
      .map((name) => join(folder, name));
  } catch {
    return []; // Nothing cached in that folder yet.
  }
}

describe("Playwright's transform cache", () => {
  it.each([
    // Node's in-thread module hooks, which Playwright uses on Node 24: only
    // the runner writes, and the worker compiles what it alone loads in memory.
    { loader: "Node's module hooks", env: {}, written: ["playwright.config.ts", "compiled.pw.ts"] },
    // Playwright's own loader thread, whose copy of the cache code writes in
    // the worker too.
    {
      loader: "Playwright's loader thread",
      env: { PLAYWRIGHT_FORCE_ASYNC_LOADER: "1" },
      written: ["playwright.config.ts", "compiled.pw.ts", "workerOnly.ts"],
    },
  ])(
    "stays in the checkout's node_modules under $loader, and nothing reaches the temp folder",
    ({ env, written }) => {
      const files = written.map((name) => realpathSync(join(fixture, name)));
      // This run must write them again for the checks below to prove where it writes.
      for (const file of files) for (const entry of cached(file)) rmSync(entry, { force: true });
      const tmp = scratchDir("infinitary-transform-tmp-");
      const childEnv = hostEnv({
        ...env,
        TMPDIR: tmp,
        INFINITARY_FIXTURE_OUTPUT: join(scratchDir("infinitary-transform-output-"), "output"),
      });
      delete childEnv.PWTEST_CACHE_DIR;

      const run = spawnSync(
        process.execPath,
        [
          join(repoRoot, "node_modules", "@playwright", "test", "cli.js"),
          "test",
          "--config",
          join(fixture, "playwright.config.ts"),
        ],
        { cwd: repoRoot, env: childEnv, encoding: "utf8", timeout: 60_000 },
      );

      const output = `${run.stdout}\n${run.stderr}`;
      expect(run.status, output).toBe(0);
      expect(output).toContain("1 passed");
      expect(readdirSync(tmp)).toEqual([]);
      for (const file of files) {
        expect(
          cached(file).filter((entry) => entry.endsWith(".js")),
          file,
        ).toHaveLength(1);
      }
    },
  );
});
