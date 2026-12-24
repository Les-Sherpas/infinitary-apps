import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { changedLines, unfinishedFiles } from "../scripts/reflow-docs.ts";
import { scratchDir } from "./helpers/scratchDirs";

const REPO_ROOT = resolve(__dirname, "..");

// docs/forge.md's sentence on the batch's generators, as a change once wrote it.
const long =
  "This repository's batch runs the phone's generators, the app parts list's, the published contract's, the seats' call templates' and the migration order's this way (`docs/testing.md`, \"The swept batch\"); a change built on an older compiler carries only its files.";

// INF-17330: a changed line over 200 characters is asked to break; "It never asks for lines the change did not touch,
// and a merge batch is not checked."
it("asks only for what a change touched, and nothing of a merge batch", () => {
  const root = scratchDir("infinitary-long-lines-");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@localhost", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  git("init", "-q", "-b", "main");
  write("docs/forge.md", `# Forge\n\n${long}\n\nAn old line.\n`);
  write("primitives/README.md", "# Primitives\n");
  write(".claude/skills/infinitary-design/readme.md", "# Design\n");
  git("add", "-A");
  git("commit", "-q", "-m", "docs: say what the batch runs");
  const base = git("rev-parse", "HEAD");
  write("docs/forge.md", `# Forge\n\n${long}\n\nAn old line, corrected.\n`);
  write("docs/forge/new.md", `# New\n\n${long}\n`);
  const unfinished = unfinishedFiles(root, changedLines(root, base));
  expect(unfinished.map((each) => each.problems)).toEqual([
    ["docs/forge/new.md: line 3 is over 200 characters; break it at its punctuation"],
  ]);

  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, [join(REPO_ROOT, "scripts/reflow-docs.ts")], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, CHANGE_BASE: base, GITHUB_HEAD_REF: "", GITHUB_ACTIONS: "", ...env },
    });
  expect(run({}).stderr).toContain("docs/forge/new.md: line 3 is over 200 characters");
  expect(run({}).status).toBe(1);
  expect(run({ GITHUB_HEAD_REF: "infinitary-batch/06100716" }).status).toBe(0);
});
