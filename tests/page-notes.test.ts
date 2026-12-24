import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { grownPages } from "../scripts/page-notes.ts";
import { scratchDir } from "./helpers/scratchDirs";

// INF-17172, the captain's pick to split the shared files most changes clash
// on: "a change adds its own small file instead of a line" in these pages.
it("refuses a page that grows once its folder is there, and takes a correction, a removal and a new note", () => {
  const root = scratchDir("infinitary-page-notes-");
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
  const page = "docs/live-voice.md";
  const commit = () => {
    git("add", "-A");
    git("commit", "-q", "-m", "docs(calls): say what a call does");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  write(page, "# Live voice\n\nA call is quiet.\nMute stops the microphone.\n");
  const before = commit();
  write("docs/live-voice/README.md", "# Live voice notes\n");
  const base = commit();

  write(
    page,
    "# Live voice\n\nA call is quiet.\nA call ends by itself.\nMute stops the microphone.\n",
  );
  const [refused, ...others] = grownPages(root, base);
  expect(others).toEqual([]);
  expect(refused).toContain(`${page}: 1 line(s) longer than at its base`);
  expect(refused).toContain("docs/live-voice/");
  // A change that started before the folder was there is not asked to move its line.
  expect(grownPages(root, before)).toEqual([]);

  write(page, "# Live voice\n\nA call is quiet until someone speaks.\n");
  write("docs/live-voice/ending.md", "# How a call ends\n\nA call ends by itself.\n");
  expect(grownPages(root, base)).toEqual([]);
});
