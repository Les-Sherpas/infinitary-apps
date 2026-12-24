import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  GENERATED_PAGES,
  languageProblems,
  readSiteLanguages,
  reviewedFingerprints,
  type SiteLanguages,
  sourceOf,
  unrecordedParts,
} from "../scripts/docs-site-languages.ts";
import { generatedJson, parseRecords, recordLine } from "../scripts/review-records.ts";
import { scratchDir } from "./helpers/scratchDirs";

// INF-9217: two changes that each edited a different part of one English docs
// page, and recorded its translations, clashed in every translation on the one
// fingerprint line both rewrote, so a batch left one of them out. INF-17300's
// part batch-fingerprints: two changes to one part no longer clash either,
// since the batch computes the combined part's fingerprint from the re-reads
// each change recorded, and only from those. Each case combines two such
// changes to the site's own pages with real git, as a batch does.

const site = readSiteLanguages();
const [, language] = [...site.languages][0] ?? [];
const name = [...(language?.pages.keys() ?? [])].find(
  (page) => !GENERATED_PAGES.has(page) && (site.english.get(page) ?? "").split(/^## /m).length > 3,
);
if (!language || !name) throw new Error("no translated page has three sections");
const english = site.english.get(name) ?? "";
const page = `${language.segment}/${name}`;
const parts = Object.keys(sourceOf(english));

/** The page with a line added just before its nth heading (from 0), so at the end of the part before it. */
function beforeHeading(text: string, heading: number, line: string): string {
  let fenced = false;
  let seen = -1;
  const lines = text.split("\n");
  const at = lines.findIndex((each) => {
    if (each.startsWith("```")) fenced = !fenced;
    if (!fenced && /^#{1,6} /.test(each)) seen += 1;
    return seen === heading;
  });
  if (at === -1) throw new Error(`the page has no heading ${heading}`);
  return [...lines.slice(0, at), line, "", ...lines.slice(at)].join("\n");
}

/** The page with a line added right under its first heading. */
function underHeading(text: string, line: string): string {
  return text.replace(/^(#{1,6} .*)$/m, `$1\n\n${line}`);
}

/** Combines two versions of a file from their common one with git's own three-way merge; throws on a clash. */
function combine(base: string, ours: string, theirs: string): string {
  const dir = scratchDir("docs-site-languages-merges-");
  const files = [base, ours, theirs].map((text, index) => {
    const file = join(dir, `${index}.md`);
    writeFileSync(file, text);
    return file;
  });
  return execFileSync("git", ["merge-file", "-p", files[1] ?? "", files[0] ?? "", files[2] ?? ""], {
    encoding: "utf8",
  });
}

/** One change to the English page, with the records its translator's stamp adds. */
function change(edited: string) {
  const before = sourceOf(english);
  const now = sourceOf(edited);
  const moved = parts.filter((part) => now[part] !== before[part]);
  const text = (source: string, part: string) => {
    const lines = source.split("\n");
    const heads = [0, ...lines.flatMap((line, at) => (/^#{1,6} /.test(line) ? [at] : []))];
    const index = parts.indexOf(part);
    return lines.slice(heads[index], heads[index + 1]).join("\n");
  };
  return {
    english: edited,
    moved,
    records: parseRecords(
      moved.map((part) => recordLine(`${page} ${part}`, text(english, part), text(edited, part))),
    ),
  };
}

/** The site with the combined English page and the fingerprints a batch kept, one change's whole copy. */
function batch(combined: string, kept: Record<string, string>): SiteLanguages {
  return {
    ...site,
    english: new Map(site.english).set(name ?? "", combined),
    recorded: new Map(site.recorded).set(page, kept),
  };
}

const onPage = (problems: string[]) => problems.filter((problem) => problem.includes(page));

describe("the docs site's translated pages in a batch", () => {
  it("combine two changes to neighbouring parts of one English page with no clash, even before a batch writes them", () => {
    const [ours, theirs] = [1, 2].map((heading) =>
      change(beforeHeading(english, heading, `An English sentence before heading ${heading}.`)),
    );
    if (!ours || !theirs) throw new Error("two changes");
    const file = (text: string) => generatedJson({ [language.segment]: sourceOf(text) });
    const fingerprints = combine(file(english), file(ours.english), file(theirs.english));
    const combined = combine(english, ours.english, theirs.english);
    expect(JSON.parse(fingerprints)[language.segment]).toEqual(sourceOf(combined));
  });

  it("compute a part two changes both edited from the re-reads both recorded", () => {
    const first = change(underHeading(english, "A sentence one change adds."));
    const second = change(beforeHeading(english, 1, "A sentence another change adds."));
    expect(second.moved).toEqual(first.moved);
    const combined = combine(english, first.english, second.english);
    const kept = batch(combined, sourceOf(first.english));
    expect(onPage(languageProblems(kept)).join("\n")).toContain("written from an earlier");
    const records = [...first.records, ...second.records];
    const written = reviewedFingerprints(kept, () => english, records);
    expect(written.recorded.get(page)).toEqual(sourceOf(combined));
    expect(onPage(languageProblems({ ...kept, recorded: written.recorded }))).toEqual([]);
    expect(onPage(unrecordedParts(kept, () => english, records))).toEqual([]);
  });

  it("leave a part stale when a change to it recorded no re-read", () => {
    const first = change(underHeading(english, "A sentence one change adds."));
    const second = change(beforeHeading(english, 1, "A sentence another change adds."));
    const combined = combine(english, first.english, second.english);
    const kept = batch(combined, sourceOf(first.english));
    const written = reviewedFingerprints(kept, () => english, first.records);
    expect(onPage(written.held)).toEqual([`${page} ${first.moved[0]}`]);
    expect(onPage(languageProblems({ ...kept, recorded: written.recorded })).join("\n")).toContain(
      "written from an earlier",
    );
    expect(onPage(unrecordedParts(kept, () => english, first.records))).toEqual([
      `${page} ${first.moved[0]}`,
    ]);
  });

  // A language added by one change, translated from the English before another change edited it.
  it("leave a new translation stale when another change moved its English past it", () => {
    const edit = change(underHeading(english, "A sentence added beside the new language."));
    const moved = edit.moved[0] ?? "";
    const added = parseRecords([recordLine(`${page} ${moved}`, "as read", "as read")]);
    const kept = batch(edit.english, sourceOf(english));
    expect(onPage(reviewedFingerprints(kept, () => english, added).held)).toEqual([
      `${page} ${moved}`,
    ]);
  });
});
