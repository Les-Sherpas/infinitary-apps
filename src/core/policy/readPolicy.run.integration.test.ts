import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOT_STARTED, TIMED_OUT } from "../../../tests/fixtures/policyProgramAnswers";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { runProgram } from "./readPolicy";

// Outside issue #2124 (part B): the policy reader tells a program it stopped
// at its time limit apart from one that answered with a refusal and one that
// could not start, so a `reg` that was only slow is asked again. Real
// programs: this Node, which runs on every system the app does, and a path
// where no program is.

describe("a program the policy reader starts", () => {
  it("answers one stopped at its time limit as timed out", async () => {
    const waits = "setTimeout(() => {}, 60_000)";
    expect(await runProgram(process.execPath, ["-e", waits], process.env, 500)).toEqual(TIMED_OUT);
  });

  it("answers one that exits refusing by its exit code and output, not timed out", async () => {
    const refuses = "process.stdout.write('ERROR: Access is denied.'); process.exit(1)";
    expect(await runProgram(process.execPath, ["-e", refuses], process.env, 10_000)).toEqual({
      code: 1,
      stdout: "ERROR: Access is denied.",
    });
  });

  it("answers one that cannot start as not started, not timed out", async () => {
    const missing = join(scratchDir("policy-program-"), "reg.exe");
    expect(await runProgram(missing, ["query"], process.env, 10_000)).toEqual(NOT_STARTED);
  });
});
