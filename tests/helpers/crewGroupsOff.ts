import { afterAll, beforeAll } from "vitest";
import { resetCrewGroups, startCrewGroups } from "../../src/core/crewGroups";

/**
 * Keeps a test file's core or work-mode run off the computer's own crew
 * groups. A booted core and `startHelper` start the crew's memory groups once
 * per process, against the computer they run on. On a Linux computer whose
 * systemd holds them, that start sets the ceiling of the computer's own crew
 * slice, overwriting a running app's, and the heavy-run line caps claims at a
 * ceiling read from the test process. Starting them first with a Mac's answer
 * makes every later start in the file keep it: no groups and no ceiling, on
 * any computer. Call it once per test file, at its top level or from a hook
 * registrar the file calls: the unit cohort shares modules between files, so
 * a call in a helper module's own top level would reach only the first file.
 * The reset after the file keeps the Mac's answer from reaching a later file
 * in the same worker that starts the groups itself.
 */
export function keepCrewGroupsOff(): void {
  beforeAll(async () => {
    resetCrewGroups();
    await startCrewGroups({
      platform: "darwin",
      uid: 501,
      env: {},
      read: () => undefined,
      exists: () => false,
      run: async () => ({ ok: false, out: "" }),
    });
  });
  afterAll(() => resetCrewGroups());
}
