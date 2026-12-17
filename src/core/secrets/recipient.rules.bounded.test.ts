import { chmodSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join, posix, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { canonical, sha256 } from "./custody";
import {
  elsewhereOperations,
  operationKeys,
  placedOperation,
  prepareRecipient,
  type RecipientFacts,
} from "./recipient";

/**
 * Intent: part 1 of INF-7917's approved plan (protected-run-check), with the
 * captain's choice "Allow for this task in place, and native programs where
 * they are". Two rules, each checked over every case up to its bound on the
 * real code:
 *
 * 1. A protected run never starts a file inside Infinitary's own command
 *    folders, whichever part of the run names it and however its path is
 *    spelled; a file outside them, even in a folder whose name starts the
 *    same, is never refused for that.
 * 2. A decision saved when a run's program or interpreter ran from a private
 *    copy keeps meeting the same run once it runs where it is: the run's keys
 *    are its own, then every key the earlier version gave it. A run whose
 *    files stood where they were in that version too gets no other key. The
 *    earlier keys are worked out here from each case's facts as that version
 *    bound them.
 */

const SEARCH = "/usr/bin:/bin";
const SLOTS = ["program", "interpreter", "file", "env-file"] as const;
const SPELLINGS = ["absolute", "relative", "link", "dot-dot"] as const;
const PLACES = ["inside", "outside", "look-alike"] as const;

describe.runIf(process.platform !== "win32")("rule 1: Infinitary's own task commands", () => {
  it("refuses exactly the runs naming a file inside the command folder, over every slot, spelling and place", async () => {
    const root = realpathSync(scratchDir("secrets-rule-commands-"));
    const folder = join(root, "Resources", "axi-bin");
    const places = {
      inside: folder,
      outside: join(root, "tools"),
      "look-alike": join(root, "Resources", "axi-bin-other"),
    };
    const cwd = join(root, "work");
    for (const dir of [...Object.values(places), cwd]) mkdirSync(dir, { recursive: true });
    let cases = 0;
    for (const place of PLACES) {
      const target = join(places[place], "infinitary-load-axi");
      writeFileSync(target, "#!/bin/sh\nexit 0\n");
      chmodSync(target, 0o755);
      for (const spelling of SPELLINGS) {
        const named = (n: string) => {
          switch (spelling) {
            case "absolute":
              return target;
            case "relative":
              return relative(cwd, target);
            case "link": {
              const link = join(cwd, `link-${place}-${n}`);
              symlinkSync(target, link);
              return link;
            }
            case "dot-dot":
              // Through its parent and back, a spelling path.join would tidy away.
              return `${places[place]}/../${basename(places[place])}/infinitary-load-axi`;
          }
        };
        for (const slot of SLOTS) {
          const id = `${place}-${spelling}-${slot}`;
          let argv: string[];
          if (slot === "program") argv = [named(id)];
          else if (slot === "file") argv = ["/bin/cat", named(id)];
          else if (slot === "env-file") argv = ["/usr/bin/env", named(id)];
          else {
            const script = join(cwd, `${id}.sh`);
            // A #! line needs an absolute interpreter, so every spelling is made absolute there.
            const interpreter = spelling === "relative" ? join(cwd, named(id)) : named(id);
            writeFileSync(script, `#!${interpreter}\nexit 0\n`);
            chmodSync(script, 0o755);
            argv = [script];
          }
          const prepared = await prepareRecipient(
            { argv, cwd, env: { KEY: "release-key" }, commands: [folder] },
            join(root, "runs", id),
            SEARCH,
          );
          const refused = "refused" in prepared && prepared.refused === "task-command";
          expect(refused, id).toBe(place === "inside");
          if (!("refused" in prepared)) await prepared.dispose();
          cases += 1;
        }
      }
    }
    expect(cases).toBe(PLACES.length * SPELLINGS.length * SLOTS.length);
  });
});

/**
 * Every way a bound file stood: copied; in place although the person could
 * change it (a native program), which the earlier version copied; in place
 * because the person cannot change it; or a Windows program. The last two ran
 * in place in every version.
 */
const EXECUTABLES = ["copied", "in-place", "fixed", "windows"] as const;
const INTERPRETERS = ["none", "copied", "in-place", "fixed", "windows"] as const;
type Kind = (typeof INTERPRETERS)[number];
const PLACE = { root: "/Users/ana/work", project: "project-1" };

/** One case's facts, as this version binds them or as the earlier version did. */
function facts(executable: Kind, interpreter: Kind, earlier: boolean): RecipientFacts {
  const file = (where: string, kind: Kind, letter: string) => ({
    path: kind === "windows" ? `C:\\Tools\\${where}.exe` : `/Users/ana/work/tools/${where}`,
    sha256: letter.repeat(64),
    copied: kind === "copied" || (earlier && kind === "in-place"),
  });
  return {
    executable: file("node", executable, "a"),
    ...(interpreter === "none" ? {} : { interpreter: file("python3", interpreter, "b") }),
    argv: ["/Users/ana/work/project/build.js", "--release"],
    inputs: [],
    cwd: "/Users/ana/work/project",
    env: { KEY: "release-key" },
    delivery: "environment",
  };
}

/**
 * The keys a version gave these facts: the project key first when the run
 * names one (`placedOperation`, which this change leaves as it was), then the
 * digest of the facts, bound to the computer when it runs on another one.
 */
function keysOf(one: RecipientFacts, project: boolean, there: boolean): string[] {
  const bound = sha256(canonical(there ? { computer: "work-mac-1", facts: one } : one));
  const placed = project ? placedOperation(one, { ...PLACE, named: PLACE.root }, posix) : undefined;
  return placed ? [placed, bound] : [bound];
}

describe("rule 2: a saved decision keeps meeting the same run", () => {
  it("holds every earlier key after the run's own, over every program, interpreter, project and computer", () => {
    let cases = 0;
    for (const executable of EXECUTABLES)
      for (const interpreter of INTERPRETERS)
        for (const project of [false, true])
          for (const there of [false, true]) {
            const now = facts(executable, interpreter, false);
            // What the recipient reports: every changeable file it left in place, a Windows program too.
            const checkedAgain = (
              [
                [now.executable, executable],
                [now.interpreter, interpreter],
              ] as const
            ).flatMap(([file, kind]) =>
              file && (kind === "in-place" || kind === "windows") ? [file.path] : [],
            );
            const keys = there
              ? elsewhereOperations("work-mac-1", now, project ? PLACE : undefined, checkedAgain)
              : operationKeys(
                  now,
                  project ? { ...PLACE, named: PLACE.root } : undefined,
                  posix,
                  checkedAgain,
                );
            const own = keysOf(now, project, there);
            const moved = executable === "in-place" || interpreter === "in-place";
            const earlier = moved
              ? keysOf(facts(executable, interpreter, true), project, there)
              : [];
            const id = `${executable}/${interpreter}/${project ? "project" : "none"}/${there ? "there" : "here"}`;
            expect(keys.operation, id).toBe(own[0]);
            expect(keys.operations, id).toEqual([...own, ...earlier]);
            cases += 1;
          }
    expect(cases).toBe(EXECUTABLES.length * INTERPRETERS.length * 2 * 2);
  });
});
