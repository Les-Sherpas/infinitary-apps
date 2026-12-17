/**
 * Old and new wording side by side (docs/testing.md, "Capturing pictures of a
 * change"). A change in this repository that rewords a rule shows each
 * reworded passage's old and new wording on its plan card and merge card, in
 * place of a no-picture line.
 *
 *   node scripts/wording-change.mjs --out <file.html> [--base <commit> [--head <commit>]] -- <path>...
 *
 * With --base it compares that commit with --head (HEAD unless named), for a
 * merge card; with none it compares HEAD with the working copy's uncommitted
 * edit, for a plan card. It writes the card's section body to --out and
 * prints the story section, `{title, place, body, text}`, as JSON: place
 * before-after, body the written file, text the pull request's lines.
 *
 * The marks come from `git diff --word-diff=porcelain` and each side's
 * wording from the same diff's lines, never from the author: removed words
 * are struck through on --danger-dim and added words sit on --ok-dim.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const TITLE = "Old and new wording";
/** The story's own bound on a section's pull request lines. */
export const TEXT_LINES_MAX = 20;

/**
 * The hunks of a unified diff: each one's path, the numbers in its header and
 * its lines as git printed them, prefix included.
 */
function hunksOf(diff) {
  const hunks = [];
  let path;
  let hunk;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      path = undefined;
      hunk = undefined;
    } else if (!hunk && line.startsWith("--- a/")) {
      path = line.slice(6);
    } else if (!hunk && line.startsWith("+++ b/")) {
      path = line.slice(6);
    } else if (line.startsWith("@@ ")) {
      const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!header || path === undefined) throw new Error(`unreadable hunk: ${line}`);
      hunk = { path, header: header[0], oldStart: Number(header[1]), newStart: Number(header[3]), lines: [] };
      hunks.push(hunk);
    } else if (hunk && line.length > 0) {
      hunk.lines.push(line);
    }
  }
  return hunks;
}

const space = (char) => /\s/.test(char);

/**
 * One side's lines, exactly as its file holds them, split into runs: the
 * words of `pieces` marked changed (`sign` lines of the word diff) sit in
 * changed runs, and a space is changed only between two words of one changed
 * piece, so the space beside a mark stays outside it.
 */
function markLines(lines, pieces, sign, where) {
  const owner = lines.map((line) => new Array(line.length));
  let row = 0;
  let column = 0;
  const nextWordChar = () => {
    while (row < lines.length && (column >= lines[row].length || space(lines[row][column]))) {
      if (column >= lines[row].length) {
        row += 1;
        column = 0;
      } else column += 1;
    }
  };
  pieces.forEach((piece, index) => {
    for (let at = 1; at < piece.length; at += 1) {
      if (space(piece[at])) continue;
      nextWordChar();
      if (row >= lines.length || lines[row][column] !== piece[at]) {
        throw new Error(`the word diff of ${where} does not match its lines`);
      }
      owner[row][column] = { index, changed: piece[0] === sign };
      column += 1;
    }
  });
  nextWordChar();
  if (row < lines.length) throw new Error(`the word diff of ${where} does not match its lines`);
  return lines
    .map((line, row) => {
      const runs = [];
      for (let at = 0; at < line.length; at += 1) {
        let changed = owner[row][at]?.changed ?? false;
        if (!owner[row][at]) {
          const before = owner[row].findLast((each, index) => each && index < at);
          const after = owner[row].find((each, index) => each && index > at);
          changed = Boolean(before?.changed && after && before.index === after.index);
        }
        const last = runs[runs.length - 1];
        if (last && last.changed === changed) last.text += line[at];
        else runs.push({ text: line[at], changed });
      }
      return runs;
    })
    // A blank line holds no wording to compare.
    .filter((runs) => runs.some((run) => run.text.trim() !== ""));
}

/**
 * The reworded passages: one per hunk, each side a list of lines, each line a
 * list of `{text, changed}` runs. `diff` is git's porcelain word diff, which
 * says which words changed, and `plain` the same diff without --word-diff,
 * which gives each side's lines exactly. Porcelain alone cannot: between
 * shared words it prints only the new side's spaces and line breaks, so a
 * word run only the old side has loses the space before it, and an old line
 * the new side breaks in several would be split in its places.
 */
export function parsePorcelain(diff, plain) {
  const words = hunksOf(diff);
  const exact = hunksOf(plain);
  if (words.length !== exact.length) throw new Error("the word diff and the line diff hold different hunks");
  const passages = words.map((hunk, index) => {
    const lines = exact[index];
    if (lines.path !== hunk.path || lines.header !== hunk.header) {
      throw new Error(`the line diff has ${lines.path} ${lines.header} where the word diff has ${hunk.path} ${hunk.header}`);
    }
    const side = (sign) => lines.lines.filter((line) => line[0] === sign).map((line) => line.slice(1));
    const where = `${hunk.path} ${hunk.header}`;
    return {
      path: hunk.path,
      oldStart: hunk.oldStart,
      newStart: hunk.newStart,
      before: markLines(side("-"), hunk.lines.filter((line) => line[0] === " " || line[0] === "-"), "-", where),
      after: markLines(side("+"), hunk.lines.filter((line) => line[0] === " " || line[0] === "+"), "+", where),
    };
  });
  return passages.filter((each) => each.before.length > 0 || each.after.length > 0);
}

/** The passages between two versions of the named paths, read from git in `cwd`. */
export function wordingChange({ cwd, base, head = "HEAD", paths }) {
  if (paths.length === 0) throw new Error("name the rule files to compare after --");
  const versions = base ? [base, head] : ["HEAD"];
  const diff = (...options) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.quotepath=false",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-renames",
        "--unified=0",
        ...options,
        ...versions,
        "--",
        ...paths,
      ],
      { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
  // Words are runs of non-space, as git splits them by default. Naming the
  // regex keeps a diff.wordRegex setting or a diff driver's own from counting
  // other characters as the space between words, which the lines would then
  // not match.
  return parsePorcelain(diff("--word-diff=porcelain", "--word-diff-regex=[^[:space:]]+"), diff());
}

const escape = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DEL =
  "text-decoration:line-through;background:var(--danger-dim);color:inherit;border-radius:3px;padding:0 2px";
const INS = "text-decoration:none;background:var(--ok-dim);color:inherit;border-radius:3px;padding:0 2px";

function drawLine(runs, mark) {
  return runs
    .map((run) => (run.changed ? `<${mark} style="${mark === "del" ? DEL : INS}">${escape(run.text)}</${mark}>` : escape(run.text)))
    .join("");
}

function drawSide(lines, mark, absent) {
  if (lines.length === 0) return `<p class="inf-muted" style="margin:0">${absent}</p>`;
  return lines.map((runs) => `<p style="margin:0 0 var(--space-1)">${drawLine(runs, mark)}</p>`).join("");
}

const where = (passage) =>
  `${passage.path} line ${passage.after.length > 0 ? passage.newStart : passage.oldStart}`;

/** The card's section body: Before and After columns, one row per passage. */
export function drawCard(passages) {
  const cell = "min-width:0;overflow-wrap:anywhere";
  const rows = passages
    .map(
      (passage) =>
        `<p class="inf-mono inf-muted" style="grid-column:1 / -1;margin:var(--space-2) 0 0;font-size:11px">${escape(where(passage))}</p>` +
        `<div style="${cell}">${drawSide(passage.before, "del", "Not there before")}</div>` +
        `<div style="${cell}">${drawSide(passage.after, "ins", "Removed")}</div>`,
    )
    .join("\n");
  return [
    `<figure aria-label="${TITLE}, removed words struck through and added words highlighted" style="margin:0">`,
    `<div style="display:grid;grid-template-columns:1fr 1fr;gap:var(--space-1) var(--space-4)">`,
    `<p class="inf-muted" style="margin:0">Before</p><p class="inf-muted" style="margin:0">After</p>`,
    rows,
    `</div>`,
    `</figure>`,
    "",
  ].join("\n");
}

const plain = (runs) => runs.map((run) => run.text).join("");

/**
 * The pull request's lines: one diff block, old lines `-` and new lines `+`,
 * within the story's TEXT_LINES_MAX, the last line saying what it left out.
 */
export function pullRequestLines(passages) {
  const body = passages.flatMap((passage) => [
    `@@ ${where(passage)} @@`,
    ...passage.before.map((runs) => `-${plain(runs)}`),
    ...passage.after.map((runs) => `+${plain(runs)}`),
  ]);
  // The fence outruns every backtick run in the rule text, which quotes code.
  const longest = Math.max(0, ...body.map((line) => Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length))));
  const fence = "`".repeat(Math.max(3, longest + 1));
  if (body.length + 2 <= TEXT_LINES_MAX) return [`${fence}diff`, ...body, fence];
  const kept = body.slice(0, TEXT_LINES_MAX - 3);
  return [
    `${fence}diff`,
    ...kept,
    fence,
    `${body.length - kept.length} more lines of reworded passages are in this change's file diff.`,
  ];
}

function main() {
  const { values, positionals } = parseArgs({
    options: { base: { type: "string" }, head: { type: "string" }, out: { type: "string" } },
    allowPositionals: true,
  });
  if (!values.out) throw new Error("name the section body file with --out");
  if (values.head && !values.base) throw new Error("--head needs --base");
  const passages = wordingChange({
    cwd: process.cwd(),
    base: values.base,
    head: values.head,
    paths: positionals,
  });
  if (passages.length === 0) throw new Error("the named files hold no reworded passage");
  const body = resolve(values.out);
  writeFileSync(body, drawCard(passages));
  process.stdout.write(
    `${JSON.stringify({ title: TITLE, place: "before-after", body, text: pullRequestLines(passages) }, null, 2)}\n`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (caught) {
    process.stderr.write(`wording-change: ${caught instanceof Error ? caught.message : String(caught)}\n`);
    process.exitCode = 1;
  }
}
