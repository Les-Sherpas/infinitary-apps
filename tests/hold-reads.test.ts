import { expect, it } from "vitest";
import { holdReadsIn } from "../scripts/hold-reads";

// The approved hold-owner plan counts aliases, including the idle ladder's saved gate and a destructured kind.
it("counts direct and aliased task-gate reads, not the record's own kind or quoted examples", () => {
  const reads = holdReadsIn(`const have = record.gate;
if (!want && have?.kind !== "captain") return;
const {gate: parked} = record;
const {kind: saved} = parked;
if (record.kind === "work" && record.gate?.kind === "captain") return;
const waits = blockers.filter(TaskService.blockerCleared);
const example = "gate.kind";
// A gate.kind example is not a read.`);
  expect(reads).toEqual([
    { line: 2, store: "gate kind" },
    { line: 4, store: "gate kind" },
    { line: 5, store: "gate kind" },
    { line: 6, store: "blocker clearance" },
  ]);
});
