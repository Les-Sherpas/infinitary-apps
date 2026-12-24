import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { before, diffHunks, ownEdits, sinceDiff } from "../scripts/affected-phone";

// Five times the fastest of five runs on a Mac, 1.3 s, for sixty cases each diffed three times by git
// (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 10_000 });

// Fix 4 of the daily velocity review, the captain's "After a pass, let a phone request find its last pass itself and
// compare words and test edits only since that pass".
// Formal verification, property: for any set of edits to a real phone test file, some made before a pass and kept as
// they were, some revised, some added after it, the diff read after the pass keeps exactly the edits made or revised
// since the pass, and undoing it from the file now gives the file with only the proven edits applied, each removed line
// at its hunk's old start. Each case is diffed by git, as the chooser reads it.
describe("a diff read after a pass, over generated edits", () => {
  const original = readFileSync(
    "ios/Infinitary/InfinitaryUITests/PhoneJourney+Sample.swift",
    "utf8",
  ).split("\n");
  // Lines whose text appears once in the file, so a removal git reports is the one the case made.
  const once = original
    .map((line, at) => ({ line, at }))
    .filter(({ line }) => line.trim() && original.filter((each) => each === line).length === 1)
    .map(({ at }) => at);
  type Edit = { at: number; removed: number; added: string[] };
  const apply = (edits: Edit[]) => {
    const lines = [...original];
    for (const edit of [...edits].sort((a, b) => b.at - a.at))
      lines.splice(edit.at, edit.removed, ...edit.added);
    return lines.join("\n");
  };
  let folder = "";
  const path = "ios/Infinitary/InfinitaryUITests/PhoneJourney+Sample.swift";
  const diff = (from: string, to: string, fullIndex = false) => {
    writeFileSync(join(folder, "from"), from);
    writeFileSync(join(folder, "to"), to);
    let text = "";
    try {
      execFileSync(
        "git",
        [
          "diff",
          "--no-index",
          "-U0",
          "--no-renames",
          ...(fullIndex ? ["--full-index"] : []),
          "from",
          "to",
        ],
        { cwd: folder, encoding: "utf8" },
      );
    } catch (error) {
      // git diff --no-index ends with status 1 when the files differ.
      text = (error as { stdout: string }).stdout;
    }
    return text.replaceAll("a/from", `a/${path}`).replaceAll("b/to", `b/${path}`);
  };

  it("keeps the edits since the pass and rebuilds the file with only the proven ones", () => {
    folder = mkdtempSync(join(tmpdir(), "phone-since-pass-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    let seed = 20261203;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    let unique = 0;
    const fresh = () => `        let probe${unique++} = "${unique}"`;
    for (let index = 0; index < 60; index++) {
      // Edits at distinct lines with at least two untouched lines between, so git reports each as its own hunk.
      const starts = once
        .filter(() => random() < 0.12)
        .filter((at, place, all) => place === 0 || at - all[place - 1]! > 3);
      const edits = starts
        .map((at): Edit & { kind: "proven" | "revised" | "new" } => {
          const kind = (["proven", "revised", "new"] as const)[Math.floor(random() * 3)]!;
          return {
            at,
            kind,
            removed: random() < 0.5 ? 1 : 0,
            added: Array.from(
              { length: Math.floor(random() * 3) + (random() < 0.5 ? 0 : 1) },
              fresh,
            ),
          };
        })
        .filter((edit) => edit.removed || edit.added.length);
      const atPass = edits.filter((edit) => edit.kind !== "new");
      const now = edits.map((edit) =>
        edit.kind === "revised" ? { ...edit, added: [...edit.added, fresh()] } : edit,
      );
      const proven = edits.filter((edit) => edit.kind === "proven");
      const base = original.join("\n");
      const changeDiff = diff(base, apply(now));
      const read = sinceDiff(
        changeDiff,
        diff(base, apply(atPass), true),
        diff(base, apply(now), true),
      );
      const hunks = diffHunks(read).get(path) ?? [];
      expect(hunks.length, `case ${index}`).toBe(now.length - proven.length);
      const rebuilt = before(apply(now), hunks);
      expect(rebuilt, `case ${index}`).toBe(apply(proven));
      // The words and generated-file readers read each removed line at its hunk's old start in the rebuilt file.
      const lines = rebuilt.split("\n");
      for (const hunk of hunks)
        expect(
          lines.slice(hunk.oldStart - 1, hunk.oldStart - 1 + hunk.removed.length),
          `case ${index}`,
        ).toEqual(hunk.removed);
    }
  });
});

// docs/testing.md, "What a task branch requests": a phone request made after only bringing the branch up to date checks
// none, and checks each edit the change made since its pass.
// Formal verification, bounded: every block of up to three lines the change adds or removes, each line one of two texts,
// between up to two of main's lines above and below, those lines free to differ between the pass and now. A block and
// its neighbors then share lines at either end, which is what lets git draw it from another line. Each edit is drawn by
// git, as the chooser reads it.
describe("an edit read at its pass and after the branch was brought up to date", () => {
  /** Every text of up to `most` lines, each line one letter of `letters`. */
  const texts = (most: number, letters: string) => {
    const all = [""];
    for (const text of all) if (text.length < most) all.push(...[...letters].map((l) => text + l));
    return all;
  };
  type Edit = { before: string; after: string };
  /** The files whose edit ownEdits counts, file N being case N's edit at the pass and now, each drawn by git. */
  const counted = (cases: { since: Edit; now: Edit }[]) => {
    const folder = mkdtempSync(join(tmpdir(), "phone-own-edits-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const lines = (text: string) => [...text].map((letter) => `${letter}\n`).join("");
    const named = new Map<string, number>();
    for (const { since, now } of cases)
      for (const edit of [since, now]) {
        const name = `${edit.before}>${edit.after}`;
        if (!named.has(name)) named.set(name, named.size);
      }
    for (const side of ["a", "b"]) mkdirSync(join(folder, side));
    for (const [name, file] of named) {
      const [from, to] = name.split(">") as [string, string];
      writeFileSync(join(folder, "a", String(file)), lines(from));
      writeFileSync(join(folder, "b", String(file)), lines(to));
    }
    const { stdout } = spawnSync(
      "git",
      ["diff", "--no-index", "--no-prefix", "-U0", "--full-index", "--no-renames", "a", "b"],
      { cwd: folder, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    const drawn = new Map(
      stdout
        .split(/^(?=diff --git )/m)
        .map((section) => [Number(/^diff --git a\/(\d+)/.exec(section)?.[1]), section]),
    );
    expect(drawn.size).toBe(named.size);
    const read = (edit: Edit, file: number) =>
      drawn
        .get(named.get(`${edit.before}>${edit.after}`)!)!
        .replace(/^(diff --git a\/)\d+( b\/)\d+/, `$1${file}$2${file}`)
        .replace(/^(--- a\/|\+\+\+ b\/)\d+$/gm, `$1${file}`);
    const sides = ({ before: from, after: to }: Edit) => ({
      before: lines(from),
      after: lines(to),
    });
    return ownEdits(
      cases.map(({ since }, file) => read(since, file)).join(""),
      cases.map(({ now }, file) => read(now, file)).join(""),
      (file) => ({
        since: sides(cases[Number(file)]!.since),
        now: sides(cases[Number(file)]!.now),
      }),
    ).map((file) => cases[Number(file)]!);
  };
  /** Both edits of a block between main's lines: adding it, then removing it. */
  const both = (atPass: string[], now: string[]) => {
    const [above, block, below] = atPass as [string, string, string];
    const [aboveNow, blockNow, belowNow] = now as [string, string, string];
    const added = {
      since: { before: above + below, after: above + block + below },
      now: { before: aboveNow + belowNow, after: aboveNow + blockNow + belowNow },
    };
    const reversed = (edit: Edit) => ({ before: edit.after, after: edit.before });
    return [added, { since: reversed(added.since), now: reversed(added.now) }];
  };

  it("counts nothing for the same block, whatever main put around it", () => {
    const around = texts(2, "ab");
    const cases = texts(3, "ab")
      .slice(1)
      .flatMap((block) =>
        around.flatMap((above) =>
          around.flatMap((below) =>
            around.flatMap((aboveNow) =>
              around.flatMap((belowNow) =>
                both([above, block, below], [aboveNow, block, belowNow]),
              ),
            ),
          ),
        ),
      );
    expect(cases.length).toBe(14 * 7 ** 4 * 2);
    expect(counted(cases)).toEqual([]);
  });

  it("counts a block whose own two lines trade places, whatever main put around it", () => {
    // `x` and `y` are the change's own lines, in no line of main's; `a` stands in both, as a closing tag does.
    const around = texts(1, "ab");
    const blocks = texts(4, "axy").filter((text) => /^a*xa*ya*$/.test(text));
    const traded = (block: string) => block.replace("x", "z").replace("y", "x").replace("z", "y");
    const cases = blocks.flatMap((block) =>
      around.flatMap((above) =>
        around.flatMap((below) =>
          around.flatMap((aboveNow) =>
            around.flatMap((belowNow) =>
              both([above, block, below], [aboveNow, traded(block), belowNow]),
            ),
          ),
        ),
      ),
    );
    expect(cases.length).toBe(10 * 3 ** 4 * 2);
    expect(counted(cases)).toHaveLength(cases.length);
  });
});
