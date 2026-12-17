import { describe, expect, it } from "vitest";
import {
  drawCard,
  type Passage,
  parsePorcelain,
  pullRequestLines,
  TEXT_LINES_MAX,
  TITLE,
} from "../scripts/wording-change.mjs";
import { storyPartRefusal } from "../src/core/pi/changePresentation";

// Part repo-rule of the approved plan for outside request #406: a change that
// rewords a rule shows its old and new wording side by side, the marks read
// from git's own word diff (docs/testing.md, "Capturing pictures of a change").

// `git diff --unified=0 --word-diff=porcelain` of AGENTS.md in this
// repository's "docs(principles): a new feature works in every setup unless a
// named reason keeps one out", which reworded one line.
const newFeatureRule = [
  "diff --git a/AGENTS.md b/AGENTS.md",
  "index 642639a6c74..8aea36be9bf 100644",
  "--- a/AGENTS.md",
  "+++ b/AGENTS.md",
  "@@ -24 +24 @@ Product vision and interaction model: `.claude/skills/infinitary-design/readme.m",
  " - **A ",
  "-rule about",
  "+new feature works in every setup, and",
  "  what every computer keeps is written ",
  "-once,",
  "+once**; a setup stays out only",
  "  for ",
  "-every computer** (`docs/helper.md`,",
  "+a named reason (`docs/principles.md`, `docs/helper.md`,",
  '  "A new feature").',
  "~",
  "",
].join("\n");
const newFeatureBefore =
  '- **A rule about what every computer keeps is written once, for every computer** (`docs/helper.md`, "A new feature").';
const newFeatureAfter =
  '- **A new feature works in every setup, and what every computer keeps is written once**; a setup stays out only for a named reason (`docs/principles.md`, `docs/helper.md`, "A new feature").';
// The same diff without --word-diff, which holds each side's lines exactly.
const newFeatureLines = [
  ...newFeatureRule.split("\n").slice(0, 5),
  `-${newFeatureBefore}`,
  `+${newFeatureAfter}`,
  "",
].join("\n");

// The same diff of "docs(agents): restore the cut scope words in the project
// rule file": two whole lines added, then words added inside a line.
const restoredRules = [
  "diff --git a/AGENTS.md b/AGENTS.md",
  "index 718902aeb3e..987b1c86d7c 100644",
  "--- a/AGENTS.md",
  "+++ b/AGENTS.md",
  "@@ -35,0 +36,2 @@ Product vision and interaction model: `.claude/skills/infinitary-design/readme.m",
  "+- **Saved sessions and failures.** Nothing prunes a session (`docs/task-retention.md`). A provider-failed turn stays a `turn_failed` event, and `src/shared/authFailure.ts` alone classifies sign-in failures (`docs/firstmate-runaway-hardening.md`).",
  "~",
  "+- **Test rows.** Seed task rows through `seedTask`, never raw SQL (`docs/e2e-contracts.md`); a migration test that reverses a column a published view reads drops the views first (`docs/ui-plugins.md`).",
  "~",
  "@@ -37 +39 @@ Product vision and interaction model: `.claude/skills/infinitary-design/readme.m",
  " - **Docs.** `docs/` holds how the project works now, in the present tense. A record of what happened (a run, a measurement, an incident, ",
  "+a status,",
  "  an executed plan, ",
  "-evidence)",
  "+evidence, a prototype)",
  "  is never committed; it goes in the change's Verified section or the task's ",
  "-report.",
  "+report, and git history keeps how a rule got there.",
  "~",
  "",
].join("\n");
const restoredDocsBefore =
  "- **Docs.** `docs/` holds how the project works now, in the present tense. A record of what happened (a run, a measurement, an incident, an executed plan, evidence) is never committed; it goes in the change's Verified section or the task's report.";
const restoredDocsAfter =
  "- **Docs.** `docs/` holds how the project works now, in the present tense. A record of what happened (a run, a measurement, an incident, a status, an executed plan, evidence, a prototype) is never committed; it goes in the change's Verified section or the task's report, and git history keeps how a rule got there.";
const restoredLines = [
  ...restoredRules.split("\n").slice(0, 6),
  restoredRules.split("\n")[7],
  restoredRules.split("\n")[9],
  `-${restoredDocsBefore}`,
  `+${restoredDocsAfter}`,
  "",
].join("\n");

// The same diffs of resources/runbooks/naming/guide.md in this repository's
// "fix(delivery): follow project instructions for Git names": a word run
// only the old side has ("saying what the work does, ..."), and three old
// lines the new side breaks in four other places.
const namingBefore = [
  "Name every commit subject and pull request title as type(scope): summary or type: summary, with ! and a BREAKING CHANGE footer when warranted. Use feat, fix, chore, test, refactor, docs or perf. feat, fix and breaking changes drive releases; never call a fix a feature merely to force a release.",
  "Name a task's branch inf/ plus a few hyphenated lowercase words saying what the work does, such as inf/fix-login-timeout, and give it as the task's branch when you file or start it; the app adds a short code.",
  "Name a temporary branch you push only to request checks, such as a diagnostic check, tmp/ plus a few hyphenated lowercase words, such as tmp/check-windows-overlay.",
];
const namingAfter = [
  "Choose each name independently from the destination repository’s instructions on its base and the standing directions that apply there. Use these defaults only where those instructions leave room. If requirements genuinely conflict, surface the specific conflict; never bypass a repository check.",
  "Name every commit subject and pull request title as type(scope): summary or type: summary by default, with ! and a BREAKING CHANGE footer when warranted. Use feat, fix, chore, test, refactor, docs or perf. Choose the accurate type, not one that forces a release. Supply the intended squash subject and body, including any release footers, even when the pull request uses different words.",
  "Name a task's branch inf/ plus a few hyphenated lowercase words and a short identifying code by default. Give the final name when filing or starting the task; omit the code when the project calls for an exact name. Leave the name out to use the title slug and task code.",
  "Name a temporary branch pushed only to request checks tmp/ plus a few hyphenated lowercase words by default, such as tmp/check-windows-overlay.",
];
const namingHeader = [
  "diff --git a/resources/runbooks/naming/guide.md b/resources/runbooks/naming/guide.md",
  "index c529e98fb3..1a8d349842 100644",
  "--- a/resources/runbooks/naming/guide.md",
  "+++ b/resources/runbooks/naming/guide.md",
  "@@ -1,3 +1,4 @@",
];
const namingWords = [
  ...namingHeader,
  `+${namingAfter[0]}`,
  "~",
  " Name every commit subject and pull request title as type(scope): summary or type: ",
  "-summary,",
  "+summary by default,",
  "  with ! and a BREAKING CHANGE footer when warranted. Use feat, fix, chore, test, refactor, docs or perf. ",
  "-feat, fix and breaking changes drive releases; never call a fix a feature merely to force",
  "+Choose the accurate type, not one that forces",
  "  a release. ",
  "+Supply the intended squash subject and body, including any release footers, even when the pull request uses different words.",
  "~",
  " Name a task's branch inf/ plus a few hyphenated lowercase words",
  "-saying what the work does, such as inf/fix-login-timeout,",
  "  and ",
  "-give it as",
  "+a short identifying code by default. Give",
  "  the ",
  "-task's branch",
  "+final name",
  "  when ",
  "-you file",
  "+filing",
  "  or ",
  "-start it;",
  "+starting",
  "  the ",
  "-app adds a short",
  "+task; omit the code when the project calls for an exact name. Leave the name out to use the title slug and task",
  "  code.",
  "~",
  " Name a temporary branch ",
  "-you push",
  "+pushed",
  "  only to request ",
  "-checks, such as a diagnostic check,",
  "+checks",
  "  tmp/ plus a few hyphenated lowercase ",
  "-words,",
  "+words by default,",
  "  such as tmp/check-windows-overlay.",
  "~",
  "",
].join("\n");
const namingLines = [
  ...namingHeader,
  ...namingBefore.map((line) => `-${line}`),
  ...namingAfter.map((line) => `+${line}`),
  "",
].join("\n");

const text = (line: Passage["before"][number]) => line.map((run) => run.text).join("");
const changed = (line: Passage["before"][number]) =>
  line.filter((run) => run.changed).map((run) => run.text);

describe("parsePorcelain", () => {
  it("gives each side of a reworded line its exact wording and git's changed words", () => {
    const [passage, ...rest] = parsePorcelain(newFeatureRule, newFeatureLines);
    expect(rest).toEqual([]);
    expect(passage?.path).toBe("AGENTS.md");
    expect(passage?.newStart).toBe(24);
    expect(passage?.before.map(text)).toEqual([newFeatureBefore]);
    expect(passage?.after.map(text)).toEqual([newFeatureAfter]);
    expect(passage?.before.map(changed)).toEqual([
      ["rule about", "once,", "every computer** (`docs/helper.md`,"],
    ]);
    expect(passage?.after.map(changed)).toEqual([
      [
        "new feature works in every setup, and",
        "once**; a setup stays out only",
        "a named reason (`docs/principles.md`, `docs/helper.md`,",
      ],
    ]);
  });

  it("gives added lines no old side and closes up the space where added words sat", () => {
    const [added, reworded] = parsePorcelain(restoredRules, restoredLines);
    expect(added?.before).toEqual([]);
    expect(added?.newStart).toBe(36);
    expect(added?.after.map(text)).toEqual([
      restoredRules.split("\n")[5]?.slice(1),
      restoredRules.split("\n")[7]?.slice(1),
    ]);
    expect(added?.after.every((line) => line.every((run) => run.changed))).toBe(true);
    expect(reworded?.before.map(text)).toEqual([
      "- **Docs.** `docs/` holds how the project works now, in the present tense. A record of what happened (a run, a measurement, an incident, an executed plan, evidence) is never committed; it goes in the change's Verified section or the task's report.",
    ]);
    expect(reworded?.after.map(text)).toEqual([
      "- **Docs.** `docs/` holds how the project works now, in the present tense. A record of what happened (a run, a measurement, an incident, a status, an executed plan, evidence, a prototype) is never committed; it goes in the change's Verified section or the task's report, and git history keeps how a rule got there.",
    ]);
  });
});

describe("parsePorcelain where the sides differ in spaces and line breaks", () => {
  it("keeps the space before a word run only the old side has, and each side's own lines", () => {
    const [passage, ...rest] = parsePorcelain(namingWords, namingLines);
    expect(rest).toEqual([]);
    expect(passage?.before.map(text)).toEqual(namingBefore);
    expect(passage?.after.map(text)).toEqual(namingAfter);
    expect(passage?.before.map(changed)).toEqual([
      [
        "summary,",
        "feat, fix and breaking changes drive releases; never call a fix a feature merely to force",
      ],
      [
        "saying what the work does, such as inf/fix-login-timeout,",
        "give it as",
        "task's branch",
        "you file",
        "start it;",
        "app adds a short",
      ],
      ["you push", "checks, such as a diagnostic check,", "words,"],
    ]);
    expect(passage?.after[0]?.every((run) => run.changed)).toBe(true);
  });

  it("refuses a line diff that is not the word diff's own", () => {
    expect(() => parsePorcelain(namingWords, newFeatureLines)).toThrow(
      "the line diff has AGENTS.md @@ -24 +24 @@ where the word diff has resources/runbooks/naming/guide.md @@ -1,3 +1,4 @@",
    );
    const otherLines = namingLines.replace("drive releases", "drives releases");
    expect(() => parsePorcelain(namingWords, otherLines)).toThrow(
      "the word diff of resources/runbooks/naming/guide.md @@ -1,3 +1,4 @@ does not match its lines",
    );
  });
});

describe("drawCard", () => {
  it("strikes removed words on --danger-dim and marks added words on --ok-dim, escaped", () => {
    const body = drawCard(parsePorcelain(newFeatureRule, newFeatureLines));
    expect(body).toMatch(
      /<del style="[^"]*line-through[^"]*var\(--danger-dim\)[^"]*">rule about<\/del>/,
    );
    expect(body).toMatch(
      /<ins style="[^"]*var\(--ok-dim\)[^"]*">new feature works in every setup, and<\/ins>/,
    );
    expect(body).toContain("&quot;A new feature&quot;");
    expect(body).toContain("AGENTS.md line 24");
  });

  it("leaves the space beside a struck word run outside its mark", () => {
    const body = drawCard(parsePorcelain(namingWords, namingLines));
    expect(body).toMatch(
      /lowercase words <del style="[^"]*">saying what the work does, such as inf\/fix-login-timeout,<\/del> and /,
    );
  });

  it("passes the merge card's own check on a story part", () => {
    expect(
      storyPartRefusal(drawCard(parsePorcelain(restoredRules, restoredLines)), TITLE),
    ).toBeUndefined();
  });
});

describe("pullRequestLines", () => {
  it("writes one diff block with the old line and the new", () => {
    expect(pullRequestLines(parsePorcelain(newFeatureRule, newFeatureLines))).toEqual([
      "```diff",
      "@@ AGENTS.md line 24 @@",
      `-${newFeatureBefore}`,
      `+${newFeatureAfter}`,
      "```",
    ]);
  });

  it("writes each side's lines as its file holds them", () => {
    expect(pullRequestLines(parsePorcelain(namingWords, namingLines))).toEqual([
      "```diff",
      "@@ resources/runbooks/naming/guide.md line 1 @@",
      ...namingBefore.map((line) => `-${line}`),
      ...namingAfter.map((line) => `+${line}`),
      "```",
    ]);
  });

  it("stays within the story's line bound and says how many lines it left out", () => {
    const many = parsePorcelain(restoredRules.repeat(5), restoredLines.repeat(5));
    const lines = pullRequestLines(many);
    expect(lines).toHaveLength(TEXT_LINES_MAX);
    // Five copies of two passages: 5 × (1 + 2) + 5 × (1 + 1 + 1) = 30 lines, 17 kept.
    expect(lines.at(-1)).toBe("13 more lines of reworded passages are in this change's file diff.");
    expect(lines.at(-2)).toBe("```");
  });
});
