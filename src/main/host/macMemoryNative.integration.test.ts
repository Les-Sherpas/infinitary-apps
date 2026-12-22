import { execFileSync } from "node:child_process";
import { hostEnv } from "@core/hostEnv";
import { describe, expect, it } from "vitest";
import { macNativeMemory } from "./macMemoryNative";
import { macPagesFromVmStat, macPressureFromSysctl, macSwapFromSysctl } from "./resourceMemory";

const run = (file: string, args: string[]) =>
  execFileSync(file, args, { encoding: "utf8", env: hostEnv(), timeout: 5_000 });

function commands() {
  return {
    pages: macPagesFromVmStat(run("/usr/bin/vm_stat", [])),
    pressure: macPressureFromSysctl(
      run("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]),
    ),
    swap: macSwapFromSysctl(run("/usr/sbin/sysctl", ["-n", "vm.swapusage"])),
  };
}

/**
 * Within a tenth, or 64 MiB, of one of the readings taken just before and
 * just after: memory moves between reads, while a wrong offset, page size
 * or unit is off by a whole factor.
 */
function nearEither(value: number, before: number, after: number): boolean {
  return [before, after].some(
    (reading) => Math.abs(value - reading) <= Math.max(reading * 0.1, 64 * 1024 ** 2),
  );
}

// INF-16346: the kernel's own answers are what vm_stat and sysctl print on
// this Mac, read near-simultaneously, so the app may stop starting them.
describe.runIf(process.platform === "darwin")("the Mac's native memory reading", () => {
  it("reads the inactive and speculative pages, pressure and swap the commands print", async () => {
    const native = macNativeMemory();
    expect(native).not.toBeNull();
    for (let round = 0; round < 3; round++) {
      const before = commands();
      const pages = await native?.pages();
      const pressure = await native?.pressure();
      const swap = await native?.swapUsedBytes();
      const after = commands();
      if (!pages || !before.pages || !after.pages) throw new Error("a page read answered nothing");
      expect(
        nearEither(pages.inactiveBytes, before.pages.inactiveBytes, after.pages.inactiveBytes),
        JSON.stringify({ pages, before, after }),
      ).toBe(true);
      expect(
        nearEither(
          pages.speculativeBytes,
          before.pages.speculativeBytes,
          after.pages.speculativeBytes,
        ),
        JSON.stringify({ pages, before, after }),
      ).toBe(true);
      expect([before.pressure, after.pressure]).toContain(pressure);
      if (swap === undefined || before.swap === undefined || after.swap === undefined) {
        throw new Error("a swap read answered nothing");
      }
      expect(nearEither(swap, before.swap, after.swap), JSON.stringify({ swap, before, after })).toBe(
        true,
      );
    }
  });
});
