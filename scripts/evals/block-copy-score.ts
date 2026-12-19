import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { EvalRun } from "./approvalHandoff.ts";
import { openModuleRunner } from "../moduleRunner.ts";

const { values } = parseArgs({ options: { out: { type: "string" }, responses: { type: "string" } } });
if (!values.out || !values.responses) throw new Error("Name out and the recorded responses");
const responses = JSON.parse(readFileSync(values.responses, "utf8")) as Record<string, EvalRun>;
const runner = await openModuleRunner();
try {
  const copy = await runner.import<typeof import("./blockCopyMark.ts")>("scripts/evals/blockCopyMark.ts");
  // Each case is rebuilt from its recorded id, which carries its arm, scenario, author and run.
  const scores = copy.scoreBlockCopyResponses(responses);
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, "block-copy-scores.json"), JSON.stringify(scores, null, 2));
  const share = (n: number | null) => (n === null ? "n/a" : n.toFixed(2));
  for (const [arm, byScenario] of Object.entries(scores.counts))
    for (const [scenario, byAuthor] of Object.entries(byScenario))
      for (const [author, count] of Object.entries(byAuthor))
        if (count.cases)
          console.log(
            `${arm} ${scenario} ${author}: ${count.marked} marked once, ${count.wholeAndOnly} whole and only, ${count.unmarked} unmarked, ${count.noCard} without a card, of ${count.cases} (${count.notEndedNormally} not ended normally)`,
          );
  for (const [arm, { all }] of Object.entries(scores.metrics))
    console.log(
      `${arm}: precision ${share(all.precision)}, recall ${share(all.recall)}, F1 ${share(all.f1)}, accuracy ${share(all.accuracy)}`,
    );
  // Host facts only: whether a marked block is the text a person would send is read in the recorded calls.
  for (const { id, failures } of scores.scores) if (failures.length) console.log(`fail ${id}: ${failures.join("; ")}`);
} finally {
  await runner.close();
}
