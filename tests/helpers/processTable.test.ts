import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processTable } from "./processTable";

// INF-16547: on a Mac mini running about 2,650 processes, `ps` printed 1.4 MB of commands, past
// execFileSync's 1 MiB default, and every test that read the whole list threw ENOBUFS. Shells
// holding long arguments make any computer's list that long.
const HOLDERS = 32;
const ARGUMENT_BYTES = 40 * 1024;

describe("processTable", () => {
  const holders: ChildProcess[] = [];

  beforeAll(async () => {
    for (let holder = 0; holder < HOLDERS; holder++) {
      // `read` waits on this test's pipe, so a holder ends when the test closes it or the worker exits.
      const child = spawn(
        "/bin/sh",
        ["-c", "read line", "sh", `--holder-${holder}=${"x".repeat(ARGUMENT_BYTES)}`],
        { stdio: ["pipe", "ignore", "ignore"] },
      );
      holders.push(child);
      await once(child, "spawn");
    }
  });

  afterAll(async () => {
    await Promise.all(
      holders.map(async (holder) => {
        if (holder.exitCode !== null || holder.signalCode !== null) return;
        const exited = once(holder, "exit");
        holder.stdin?.end();
        await exited;
      }),
    );
  });

  it("lists every process with its whole command once the list passes 1 MiB", () => {
    const table = processTable();

    const listedBytes = table.reduce((bytes, row) => bytes + row.command.length, 0);
    expect(listedBytes).toBeGreaterThan(1024 * 1024);
    expect(holders.map((holder) => table.find((row) => row.pid === holder.pid))).toEqual(
      holders.map((holder) => ({
        pid: holder.pid,
        ppid: process.pid,
        command: holder.spawnargs.join(" "),
      })),
    );
  });
});
