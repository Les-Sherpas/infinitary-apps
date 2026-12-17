import { spawn, spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { belowTaskScore } from "../../tests/helpers/belowTaskScore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { crewCeiling, resetCrewGroups } from "./crewGroups";
import { asTaskProgram, TASK_OOM_SCORE_ADJ } from "./taskPrograms";

// #480 (INF-11789's plan, part 1): on Linux every program the app starts for a task starts
// with a higher out-of-memory score than the app, so the kernel's killer stops it first.
const linux = process.platform === "linux";
const ownScore = () => Number(readFileSync("/proc/self/oom_score_adj", "utf8"));

describe("asTaskProgram", () => {
  beforeAll(() => {
    if (linux) belowTaskScore();
  });

  it("leaves the command alone on a Mac and on Windows", () => {
    for (const platform of ["darwin", "win32"] as const) {
      expect(asTaskProgram("pnpm", ["install", "--frozen-lockfile"], platform)).toEqual({
        file: "pnpm",
        args: ["install", "--frozen-lockfile"],
      });
    }
  });

  it.runIf(linux)("starts the program at the task score, above the app's own", () => {
    expect(ownScore()).toBeLessThan(TASK_OOM_SCORE_ADJ);
    const command = asTaskProgram("cat", ["/proc/self/oom_score_adj"]);
    const run = spawnSync(command.file, command.args, { encoding: "utf8" });
    expect(run.stdout.trim()).toBe("500");
    expect(run.status).toBe(0);
  });

  it.runIf(linux)("keeps a score that is already higher", () => {
    const command = asTaskProgram("cat", ["/proc/self/oom_score_adj"]);
    // Raising one's own score needs no privilege, so the parent here starts at 700 itself.
    const run = spawnSync(
      "/bin/sh",
      [
        "-c",
        'echo 700 > /proc/self/oom_score_adj && exec "$@"',
        "sh",
        command.file,
        ...command.args,
      ],
      { encoding: "utf8" },
    );
    expect(run.stdout.trim()).toBe("700");
  });

  it.runIf(linux)("passes the program its arguments, output and exit status word for word", () => {
    const words = ["two words", `it's "quoted"`, "$HOME", "*", ""];
    const command = asTaskProgram("/bin/sh", ["-c", 'printf "%s|" "$@"; exit 3', "sh", ...words]);
    const run = spawnSync(command.file, command.args, { encoding: "utf8" });
    expect(run.stdout).toBe(`two words|it's "quoted"|$HOME|*||`);
    expect(run.status).toBe(3);
    const missing = asTaskProgram("infinitary-no-such-program", []);
    expect(spawnSync(missing.file, missing.args, { stdio: "ignore" }).status).toBe(127);
  });

  it.runIf(linux)(
    "execs the program in place, so its pid and signals are the program's own",
    async () => {
      const command = asTaskProgram("/bin/sleep", ["30"]);
      const child = spawn(command.file, command.args, { stdio: "ignore" });
      try {
        await expect
          .poll(() => readFileSync(`/proc/${child.pid}/comm`, "utf8").trim(), { timeout: 3_000 })
          .toBe("sleep");
      } finally {
        child.kill("SIGTERM");
      }
      const signal = await new Promise((resolve) => child.on("exit", (_code, sig) => resolve(sig)));
      expect(signal).toBe("SIGTERM");
    },
  );

  // #480 (INF-11789's plan, part 2): where the groups are on, the program starts
  // through systemd-run in its task's group. A stand-in systemd-run here drops
  // its own words and execs the rest, as the real one does once the scope is
  // made; the VM lab proves the real scope.
  describe("in a task's group", () => {
    afterEach(() => resetCrewGroups());
    const groupsOn = () => {
      const systemdRun = join(scratchDir("systemd-run-"), "systemd-run");
      writeFileSync(
        systemdRun,
        '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n',
      );
      chmodSync(systemdRun, 0o755);
      resetCrewGroups({
        kind: "on",
        crewFolder:
          "/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/infinitary.slice/infinitary-crew.slice",
        systemdRun,
        runtimeDir: "/run/user/1000",
        oomPolicy: true,
        ...crewCeiling(16 * 1024 ** 3),
      });
      return systemdRun;
    };
    const task = { owner: "795ec4ec", label: "pnpm test" };

    it("leaves a program with no task out of the groups", () => {
      groupsOn();
      expect(asTaskProgram("git", ["status"], "linux").args).not.toContain("--user");
    });

    it.runIf(linux)(
      "passes the program its arguments, output, exit status and the task score",
      () => {
        groupsOn();
        const words = ["two words", `it's "quoted"`, "$HOME", "*", "", "--"];
        const command = asTaskProgram(
          "/bin/sh",
          ["-c", 'printf "%s|" "$@"; cat /proc/self/oom_score_adj; exit 3', "sh", ...words],
          "linux",
          task,
        );
        const run = spawnSync(command.file, command.args, { encoding: "utf8" });
        expect(run.stdout).toBe(`two words|it's "quoted"|$HOME|*||--|500\n`);
        expect(run.status).toBe(3);
      },
    );

    it.runIf(linux)(
      "gives systemd-run the person's runtime folder when the caller's environment lacks it",
      () => {
        groupsOn();
        const command = asTaskProgram(
          "/bin/sh",
          ["-c", 'printf "%s" "$XDG_RUNTIME_DIR"'],
          "linux",
          task,
        );
        const { XDG_RUNTIME_DIR: _dropped, ...rest } = process.env;
        expect(spawnSync(command.file, command.args, { encoding: "utf8", env: rest }).stdout).toBe(
          "/run/user/1000",
        );
        expect(
          spawnSync(command.file, command.args, {
            encoding: "utf8",
            env: { ...rest, XDG_RUNTIME_DIR: "/run/user/1001" },
          }).stdout,
        ).toBe("/run/user/1001");
      },
    );
  });
});
