import type { ProgramAnswer } from "@core/policy/readPolicy";

/**
 * What the policy reader's `runProgram` answers for a program stopped at its
 * time limit and for one that could not start, as real programs gave them in
 * `src/core/policy/readPolicy.run.integration.test.ts`, so a stand-in `reg`
 * answers as the real one does.
 */
export const TIMED_OUT: ProgramAnswer = { code: -1, stdout: "", timedOut: true };
export const NOT_STARTED: ProgramAnswer = { code: -1, stdout: "" };
