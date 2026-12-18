import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { patchedDependencies } from "../scripts/apply-skipped-patches.ts";
import { hostEnv } from "../src/core/hostEnv";
import { npmRegistryStandIn, type Published, pnpmInstall } from "./helpers/npmRegistryStandIn";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * INF-13173: a worktree installed before playwright-core's patch changed got
 * the new patch's playwright-core as published from pnpm's next install,
 * since the project reaches it only through the unchanged @playwright/test.
 * Playwright's runner then ended every test at once as passed, its body never
 * run, and tests/heavy-run-place.test.ts's held journeys never started.
 * scripts/apply-skipped-patches.ts, in the project's own postinstall, applies
 * a patch pnpm left out. This runs the project's own pnpm against a stand-in
 * registry publishing three packages shaped as Playwright's are: a test
 * package, its runner, and the runner's patched core.
 */

const repoRoot = join(__dirname, "..");
const script = "scripts/apply-skipped-patches.ts";

/** The project's own package.json, whose postinstall runs the step. */
const own = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
  type: string;
  scripts: { postinstall: string };
};

/** A patch of the published core's one line, as `pnpm patch-commit` writes one. */
const corePatch = (clock: string) =>
  [
    "diff --git a/clock.js b/clock.js",
    "index 0000000..1111111 100644",
    "--- a/clock.js",
    "+++ b/clock.js",
    "@@ -1 +1 @@",
    '-exports.clock = "wall";',
    `+exports.clock = "${clock}";`,
    "",
  ].join("\n");

/** A test package, its runner, and the runner's core, whose clock.js the project patches. */
const playwrightShaped: readonly Published[] = [
  {
    manifest: { name: "pw-test", version: "1.0.0", dependencies: { "pw-runner": "1.0.0" } },
    files: { "index.js": 'module.exports = require("pw-runner");\n' },
  },
  {
    manifest: { name: "pw-runner", version: "1.0.0", dependencies: { "pw-core": "1.0.0" } },
    files: { "index.js": 'module.exports = require("pw-core/clock");\n' },
  },
  {
    manifest: { name: "pw-core", version: "1.0.0" },
    files: { "clock.js": 'exports.clock = "wall";\n' },
  },
];

describe(script, () => {
  let folder: string;
  let registry: Awaited<ReturnType<typeof npmRegistryStandIn>> | undefined;

  beforeEach(() => {
    folder = scratchDir("infinitary-skipped-patches-");
  });

  afterEach(async () => {
    await registry?.close();
    registry = undefined;
    rmSync(folder, { recursive: true, force: true });
  });

  /**
   * Installs a project depending on `dependencies` with the core's patch at
   * "load", and hands back the install over it once that patch changed.
   */
  async function installWithPatchedCore(
    extra: readonly Published[],
    dependencies: Record<string, string>,
  ) {
    registry = await npmRegistryStandIn(folder, [...playwrightShaped, ...extra]);
    const served = registry.registry;
    const project = join(folder, "project");
    mkdirSync(join(project, "scripts"), { recursive: true });
    mkdirSync(join(project, "patches"), { recursive: true });
    cpSync(join(repoRoot, script), join(project, script));
    const step = own.scripts.postinstall.split("&&").find((part) => part.includes(script));
    const manifest = { type: own.type, dependencies, scripts: { postinstall: step?.trim() } };
    writeFileSync(
      join(project, "pnpm-workspace.yaml"),
      "patchedDependencies:\n  pw-core@1.0.0: patches/pw-core@1.0.0.patch\n",
    );
    const patch = join(project, "patches", "pw-core@1.0.0.patch");

    writeFileSync(patch, corePatch("load"));
    const first = await pnpmInstall(folder, served, manifest, {}, [
      "install",
      "--no-frozen-lockfile",
    ]);

    // The patch changes in a commit that brings its lockfile, written by an
    // install elsewhere; the first folder then installs from that lockfile
    // over its first install, as a pull or a reused worktree does.
    const installOver = async () => {
      const elsewhere = join(folder, "elsewhere");
      mkdirSync(join(elsewhere, "project", "patches"), { recursive: true });
      cpSync(
        join(project, "pnpm-workspace.yaml"),
        join(elsewhere, "project", "pnpm-workspace.yaml"),
      );
      writeFileSync(
        join(elsewhere, "project", "patches", "pw-core@1.0.0.patch"),
        corePatch("deadline"),
      );
      const committed = await pnpmInstall(elsewhere, served, manifest, {}, [
        "install",
        "--no-frozen-lockfile",
        "--ignore-scripts",
      ]);
      expect(committed.status, committed.output).toBe(0);
      writeFileSync(patch, corePatch("deadline"));
      cpSync(join(elsewhere, "project", "pnpm-lock.yaml"), join(project, "pnpm-lock.yaml"));
      return pnpmInstall(folder, served, manifest, {}, ["install", "--frozen-lockfile"]);
    };
    return { project, store: join(project, "node_modules", ".pnpm"), first, installOver };
  }

  // The project's own pnpm, three times (docs/test-cohorts.md, "Budgets").
  it("applies a changed patch pnpm left out of an install over an earlier one", {
    timeout: 20_000,
  }, async () => {
    const { store, first, installOver } = await installWithPatchedCore([], { "pw-test": "1.0.0" });
    // The clock the project gets through the runner's own link to its core.
    const clock = () =>
      readFileSync(join(store, "pw-runner@1.0.0", "node_modules", "pw-core", "clock.js"), "utf8");

    expect(first.status, first.output).toBe(0);
    expect(clock()).toBe('exports.clock = "load";\n');

    const again = await installOver();
    expect(again.status, again.output).toBe(0);
    expect(clock()).toBe('exports.clock = "deadline";\n');
  });

  // A package that names the patched one as a peer gets a new folder of its
  // own when the patch changes, as @vitest/browser-playwright does with
  // playwright. pnpm keeps the earlier folder for a week, unused, still
  // linking the earlier patch's copy, which the changed patch neither fits
  // nor came off.
  it("leaves alone the copy an earlier install's unused folders still link", {
    timeout: 20_000,
  }, async () => {
    const peer: Published = {
      manifest: { name: "pw-plugin", version: "1.0.0", peerDependencies: { "pw-core": "1.0.0" } },
      files: { "index.js": 'module.exports = require("pw-core/clock");\n' },
    };
    const { project, store, first, installOver } = await installWithPatchedCore([peer], {
      "pw-test": "1.0.0",
      "pw-plugin": "1.0.0",
      "pw-core": "1.0.0",
    });
    // The pw-plugin folder in pnpm's store the project links now.
    const linkedPlugin = () =>
      basename(dirname(dirname(realpathSync(join(project, "node_modules", "pw-plugin")))));
    // The clock a pw-plugin folder links to.
    const clock = (pluginFolder: string) =>
      readFileSync(join(store, pluginFolder, "node_modules", "pw-core", "clock.js"), "utf8");

    expect(first.status, first.output).toBe(0);
    const earlier = linkedPlugin();
    expect(clock(earlier)).toBe('exports.clock = "load";\n');

    const again = await installOver();
    expect(again.status, again.output).toBe(0);
    expect(linkedPlugin()).not.toBe(earlier);
    expect(clock(linkedPlugin())).toBe('exports.clock = "deadline";\n');
    expect(clock(earlier)).toBe('exports.clock = "load";\n');
  });

  it("checks every patch the project's own pnpm-workspace.yaml names, as pnpm reads them", () => {
    const read = spawnSync("pnpm", ["config", "get", "patchedDependencies", "--json"], {
      cwd: repoRoot,
      env: hostEnv(),
      encoding: "utf8",
    });
    expect(read.status, read.stderr).toBe(0);
    const checked = patchedDependencies(repoRoot).map(
      ({ name, version, patch }) => [`${name}@${version}`, patch] as const,
    );
    expect(Object.fromEntries(checked)).toEqual(JSON.parse(read.stdout));
  });

  // A merge batch's Windows installer check failed its install on every
  // patch: Git for Windows checks text out with CRLF line endings
  // (core.autocrlf), and git apply read each CRLF line as differing from the
  // LF file pnpm installed.
  it("reaches a Windows checkout with every patch as committed", () => {
    const git = (cwd: string, ...args: string[]) => {
      const run = spawnSync("git", args, { cwd, env: hostEnv(), encoding: "utf8" });
      expect(run.status, run.stderr).toBe(0);
    };
    const committed = join(folder, "committed");
    const patches = patchedDependencies(repoRoot).map(({ patch }) => relative(repoRoot, patch));
    mkdirSync(join(committed, "patches"), { recursive: true });
    cpSync(join(repoRoot, ".gitattributes"), join(committed, ".gitattributes"));
    for (const patch of patches) cpSync(join(repoRoot, patch), join(committed, patch));
    git(committed, "init", "-q");
    git(committed, "add", "-A");
    git(committed, "-c", "user.name=T", "-c", "user.email=t@l", "commit", "-q", "-m", "patches");
    const windows = join(folder, "windows");
    git(folder, "clone", "-q", "-c", "core.autocrlf=true", committed, windows);
    for (const patch of patches) {
      expect(readFileSync(join(windows, patch), "utf8"), patch).toBe(
        readFileSync(join(committed, patch), "utf8"),
      );
    }
  });
});
