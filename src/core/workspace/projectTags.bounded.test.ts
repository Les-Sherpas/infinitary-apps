import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { tipsHolding } from "./projectTags";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Formal verification, bounded check (docs/task-record.md, "A tag wait": a
 * tag holds a merge once the merge commit is in the tag's history): in a
 * folder with complete history, `tipsHolding` counts a tag's commit as
 * holding a commit exactly when that commit is in the tag's history, the tag
 * commit itself included. It answers every tag of a look at once since the
 * freeze diagnosis of INF-15439, where asking git about each tag in turn
 * started thousands of processes at an app start.
 *
 * Every history of up to `BOUND` commits, each commit with up to two parents
 * among the commits before it, is written into one folder as its own
 * unconnected history. Each of its commits is asked against every commit of
 * every history, and the answer is compared with the history worked out from
 * the parents this file chose.
 */
const BOUND = 4;

/** Every way to give commit `index` no parent, one, or two among the commits before it. */
function parentChoices(index: number): number[][] {
  const choices: number[][] = [[]];
  for (let a = 0; a < index; a++) {
    choices.push([a]);
    for (let b = a + 1; b < index; b++) choices.push([a, b], [b, a]);
  }
  return choices;
}

/** Every history of `BOUND` commits, as each commit's parents by index. */
function histories(): number[][][] {
  let shapes: number[][][] = [[]];
  for (let index = 0; index < BOUND; index++)
    shapes = shapes.flatMap((shape) => parentChoices(index).map((parents) => [...shape, parents]));
  return shapes;
}

/** Commit `index` and every commit its parents reach. */
function historyOf(shape: number[][], index: number): Set<number> {
  const reached = new Set<number>();
  const next = [index];
  while (next.length) {
    const at = next.pop() as number;
    if (reached.has(at)) continue;
    reached.add(at);
    next.push(...(shape[at] ?? []));
  }
  return reached;
}

// Measured on a Mac at 4.3 s for the one case, 400 git processes (docs/test-cohorts.md, "Budgets").
describe("tipsHolding over every small history", { timeout: 25_000 }, () => {
  it(`counts a tag as holding a commit exactly when the commit is in its history, up to ${BOUND} commits`, async () => {
    const shapes = histories();
    const folder = scratchDir("infinitary-tips-holding-");
    execFileSync("git", ["-C", folder, "init", "--quiet"]);
    // One fast-import writes every history; each commit's own message keeps two roots from being one commit.
    const stream: string[] = [];
    const mark = (shape: number, index: number) => shape * BOUND + index + 1;
    shapes.forEach((shape, s) => {
      shape.forEach((parents, index) => {
        const message = `history ${s} commit ${index}\n`;
        stream.push(
          `commit refs/heads/h${s}c${index}`,
          `mark :${mark(s, index)}`,
          "committer Test <test@localhost> 1700000000 +0000",
          `data ${Buffer.byteLength(message)}`,
          message,
        );
        const [first, ...others] = parents;
        if (first !== undefined) stream.push(`from :${mark(s, first)}`);
        for (const other of others) stream.push(`merge :${mark(s, other)}`);
      });
    });
    const marks = join(folder, ".git", "marks");
    execFileSync("git", ["-C", folder, "fast-import", "--quiet", `--export-marks=${marks}`], {
      input: `${stream.join("\n")}\n`,
    });
    const commitOf = new Map(
      readFileSync(marks, "utf8")
        .trim()
        .split("\n")
        .map((line) => line.slice(1).split(" ") as [string, string])
        .map(([at, commit]) => [Number(at), commit]),
    );
    const sha = (shape: number, index: number) => commitOf.get(mark(shape, index)) as string;
    const every = shapes.flatMap((shape, s) => shape.map((_, index) => sha(s, index)));
    expect(new Set(every).size).toBe(shapes.length * BOUND);

    const wrong: string[] = [];
    for (const [s, shape] of shapes.entries()) {
      for (let index = 0; index < BOUND; index++) {
        const expected = new Set(
          shape.flatMap((_, tip) => (historyOf(shape, tip).has(index) ? [sha(s, tip)] : [])),
        );
        const held = await tipsHolding(folder, sha(s, index), every);
        const same =
          held !== undefined &&
          held.size === expected.size &&
          [...held].every((tip) => expected.has(tip));
        if (!same) wrong.push(`history ${JSON.stringify(shape)}, commit ${index}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
