/**
 * Three docs pages grew a line or a section with most changes, so changes
 * waiting for one merge batch clashed there and were sent back to rebuild.
 * Each now has a folder that takes what is new as a file of its own
 * (docs/README.md, "Pages that grow by files"), and this check refuses a
 * change that leaves one of the pages longer than its base had it.
 *
 *   node scripts/page-notes.ts     exits 1 naming each page that grew
 *
 * A merge batch is not checked: a change approved before the folders existed
 * may still carry its own lines, and refusing it there would hold every
 * change beside it.
 */
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { baseRef } from "./check-changed.ts";
import { printErrors } from "./github-errors.ts";

/** Each page and the folder its new facts go in. */
export const PAGE_NOTES: Readonly<Record<string, string>> = {
  "docs/live-voice.md": "docs/live-voice",
  "docs/i18n.md": "docs/i18n",
  "docs/saved-data-compatibility.md": "docs/saved-data",
};

/** Each page of `root` that is longer than at `base`, once `base` has the page's folder. */
export function grownPages(root: string, base: string): string[] {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  return Object.entries(PAGE_NOTES).flatMap(([page, folder]) => {
    if (!git("ls-tree", "--name-only", base, "--", `${folder}/README.md`)) return [];
    const [added, removed] = git("diff", "--numstat", "--no-renames", base, "--", page).split("\t").map(Number);
    const grew = (added ?? 0) - (removed ?? 0);
    if (!(grew > 0)) return [];
    return [
      `${page}: ${grew} line(s) longer than at its base; put what is new in a file of its own in ${folder}/ and keep this page to corrections (docs/README.md, "Pages that grow by files")`,
    ];
  });
}

function main(): number {
  if (process.env.GITHUB_HEAD_REF?.startsWith("infinitary-batch/")) {
    console.log("page notes: a merge batch is not checked");
    return 0;
  }
  const root = process.cwd();
  const problems = grownPages(root, process.env.CHANGE_BASE || baseRef(root));
  if (problems.length) {
    printErrors(problems, { title: "A page that grows by files" });
    return 1;
  }
  console.log(`page notes: none of ${Object.keys(PAGE_NOTES).length} pages grew`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
