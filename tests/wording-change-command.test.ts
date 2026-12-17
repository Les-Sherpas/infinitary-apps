import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TITLE } from "../scripts/wording-change.mjs";

// Part repo-rule of the approved plan for outside request #406: the command
// writes a story section from real git, for a merge card from --base and for
// a plan card from the uncommitted edit (docs/testing.md, "Capturing pictures
// of a change").

// AGENTS.md's line before and after this repository's "docs(principles): a
// new feature works in every setup unless a named reason keeps one out".
const newFeatureBefore =
  '- **A rule about what every computer keeps is written once, for every computer** (`docs/helper.md`, "A new feature").';
const newFeatureAfter =
  '- **A new feature works in every setup, and what every computer keeps is written once**; a setup stays out only for a named reason (`docs/principles.md`, `docs/helper.md`, "A new feature").';

describe("the command", () => {
  const script = resolve(__dirname, "../scripts/wording-change.mjs");
  let home: string | undefined;
  afterEach(() => {
    if (home) rmSync(home, { recursive: true, force: true });
    home = undefined;
  });
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      cwd,
      encoding: "utf8",
    }).trim();

  it("reads a committed rewording from --base, and an uncommitted one with no base", () => {
    home = mkdtempSync(join(tmpdir(), "wording-change-"));
    const repo = join(home, "repo");
    git(home, "init", "-q", repo);
    writeFileSync(join(repo, "AGENTS.md"), `# Rules\n\n${newFeatureBefore}\n`);
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "old");
    const base = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "AGENTS.md"), `# Rules\n\n${newFeatureAfter}\n`);

    const run = (...args: string[]) =>
      JSON.parse(
        execFileSync(process.execPath, [script, ...args], { cwd: repo, encoding: "utf8" }),
      );
    const planBody = join(home, "plan.html");
    const plan = run("--out", planBody, "--", "AGENTS.md");
    expect(plan).toEqual({
      title: TITLE,
      place: "before-after",
      body: planBody,
      text: [
        "```diff",
        "@@ AGENTS.md line 3 @@",
        `-${newFeatureBefore}`,
        `+${newFeatureAfter}`,
        "```",
      ],
    });
    expect(readFileSync(planBody, "utf8")).toContain(">rule about</del>");

    git(repo, "commit", "-qam", "new");
    const mergeBody = join(home, "merge.html");
    const merge = run("--base", base, "--out", mergeBody, "--", "AGENTS.md");
    expect(merge.text).toEqual(plan.text);
    expect(readFileSync(mergeBody, "utf8")).toBe(readFileSync(planBody, "utf8"));
  });

  it("shows each side's own words and spaces where a word is dropped or a line is broken in several", () => {
    home = mkdtempSync(join(tmpdir(), "wording-change-"));
    const repo = join(home, "repo");
    git(home, "init", "-q", repo);
    const dropped =
      "Name a temporary branch tmp/ plus a few hyphenated lowercase words by default.";
    const sentence = "One sentence that the new version breaks across several lines, with care.";
    writeFileSync(join(repo, "AGENTS.md"), `# Rules\n\n${dropped}\n\n${sentence}\n`);
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "old");
    const base = git(repo, "rev-parse", "HEAD");
    const broken = [
      "One sentence that the new version",
      "breaks  across several",
      "lines, with more care.",
    ];
    writeFileSync(
      join(repo, "AGENTS.md"),
      `# Rules\n\nName a temporary branch tmp/ plus a few lowercase words by default.\n\n${broken.join("\n")}\n`,
    );
    git(repo, "commit", "-qam", "new");

    const body = join(home, "merge.html");
    const merge = JSON.parse(
      execFileSync(process.execPath, [script, "--base", base, "--out", body, "--", "AGENTS.md"], {
        cwd: repo,
        encoding: "utf8",
      }),
    );
    expect(merge.text).toEqual([
      "```diff",
      "@@ AGENTS.md line 3 @@",
      `-${dropped}`,
      "+Name a temporary branch tmp/ plus a few lowercase words by default.",
      "@@ AGENTS.md line 5 @@",
      `-${sentence}`,
      ...broken.map((line) => `+${line}`),
      "```",
    ]);
    const card = readFileSync(body, "utf8");
    expect(card).toMatch(/a few <del style="[^"]*">hyphenated<\/del> lowercase/);
    expect(card).toContain(`>${sentence}</p>`);
  });
});
