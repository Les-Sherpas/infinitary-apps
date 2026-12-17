import { describe, expect, it } from "vitest";
import { inCrewShell } from "./loopbackCaller";
import type { ProcessReading } from "./processResources";
import { ShellGroups } from "./shellGroups";
import { setGroupsFromJobs } from "./windowsProcesses";

/**
 * The rule (docs/axi-commands.md, "Never the crew's"): on Windows a program
 * is in a crewmate shell's group exactly when a job the app made for that
 * shell lists it, by the birth the app kept for the job, while the shell's
 * task is open, whatever jobs the app made inside that job, such as a heavy
 * run's; and its group is the innermost job that lists it.
 *
 * Bounded check over every case of up to three jobs and three programs: each
 * job made at the top or inside an earlier one, each program in no job or
 * innermost in any one, and each job claimed by no shell, by an open task's
 * shell with the job's own birth, by an open task's shell with another birth
 * (a later job under a reused number), or by a closed task's shell. The
 * expected answers come from the rule, read off the case itself.
 */
const JOBS = [0, 1, 2] as const;
const PROGRAMS = [1, 2, 3] as const;
const CLAIMS = ["none", "open", "other birth", "closed"] as const;
type Claim = (typeof CLAIMS)[number];

const leader = (job: number) => 101 + job;
const birth = (job: number) => `win:13407741130618${job}`;
const BIRTHS = new Map(JOBS.map((job) => [leader(job), birth(job)]));

/** Each job's outer job, always an earlier one: a job the app makes for a program already in a job is made inside it. */
const NESTINGS: (number | undefined)[][] = [];
for (const second of [undefined, 0])
  for (const third of [undefined, 0, 1]) NESTINGS.push([undefined, second, third]);

function* every<T>(choices: readonly T[], count: number): Generator<T[]> {
  if (count === 0) {
    yield [];
    return;
  }
  for (const rest of every(choices, count - 1))
    for (const choice of choices) yield [...rest, choice];
}

describe("a Windows program in a crewmate shell's job, through any jobs made inside it", () => {
  it("reads as the crew's exactly when an open task's shell job lists it, in every case up to three jobs and three programs", () => {
    let cases = 0;
    let crewThroughInnerJob = 0;
    for (const outer of NESTINGS)
      for (const innermost of every<number | undefined>([undefined, ...JOBS], PROGRAMS.length))
        for (const claims of every<Claim>(CLAIMS, JOBS.length)) {
          cases += 1;
          const lists = (job: number, program: number): boolean => {
            for (let at = innermost[program - 1]; at !== undefined; at = outer[at])
              if (at === job) return true;
            return false;
          };
          const kept = new Map<number, number[]>();
          for (const job of JOBS) {
            const programs = PROGRAMS.filter((program) => lists(job, program));
            // The app lets go of a job no program is in any more.
            if (programs.length > 0) kept.set(leader(job), programs);
          }
          const groups = new ShellGroups((owner) => owner === "open task");
          for (const job of JOBS) {
            const claim = claims[job];
            if (claim === "none") continue;
            groups.add(
              leader(job),
              claim === "closed" ? "closed task" : "open task",
              claim === "other birth" ? `win:99${job}` : birth(job),
            );
          }
          const rows: ProcessReading[] = PROGRAMS.map((pid) => ({
            pid,
            parent: 0,
            group: 0,
            started: `win:${pid}`,
            residentBytes: 0,
          }));
          setGroupsFromJobs(rows, kept, (at) => BIRTHS.get(at));
          const byPid = new Map(rows.map((row) => [row.pid, row]));
          for (const row of rows) {
            const inner = innermost[row.pid - 1];
            const crew = JOBS.some((job) => lists(job, row.pid) && claims[job] === "open");
            const answer = {
              group: row.group,
              crew: inCrewShell(row, byPid, (group) => groups.of(group)),
            };
            const expected = { group: inner === undefined ? 0 : leader(inner), crew };
            if (answer.group !== expected.group || answer.crew !== expected.crew)
              expect({ outer, innermost, claims, program: row.pid, answer }).toEqual({
                outer,
                innermost,
                claims,
                program: row.pid,
                answer: expected,
              });
            if (crew && inner !== undefined && claims[inner] !== "open") crewThroughInnerJob += 1;
          }
        }
    expect(cases).toBe(NESTINGS.length * 4 ** PROGRAMS.length * CLAIMS.length ** JOBS.length);
    // The cases the rule turns on: the crew's only through a job made inside the shell's.
    expect(crewThroughInnerJob).toBeGreaterThan(0);
  });
});
