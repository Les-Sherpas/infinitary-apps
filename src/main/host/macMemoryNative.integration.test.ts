import { execFileSync } from "node:child_process";
import { hostEnv } from "@core/hostEnv";
import koffi from "koffi";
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
 * Pages memory may move by between reads, past the readings just before and
 * after; a wrong offset or page size is several hundred off on a Mac at rest.
 */
const SLACK_PAGES = 256;
/** `sysctl` prints swap in MiB to two decimals. */
const SWAP_ROUNDING_BYTES = 0.005 * 1024 ** 2;

/** Whether `value` lies between the readings just before and just after, give or take `slack`. */
function between(value: number, before: number, after: number, slack: number): boolean {
  return value >= Math.min(before, after) - slack && value <= Math.max(before, after) + slack;
}

/** The task's references to its host port's send right (`mach_port_get_refs`). */
function hostSendReferences(): number {
  const system = koffi.load("/usr/lib/libSystem.B.dylib");
  const hostSelf = system.func("uint32_t mach_host_self()");
  const deallocate = system.func("int mach_port_deallocate(uint32_t task, uint32_t name)");
  const references = system.func(
    "int mach_port_get_refs(uint32_t task, uint32_t name, uint32_t right, _Out_ uint32_t *refs)",
  );
  const task = koffi.decode(system.symbol("mach_task_self_"), "uint32") as number;
  const host = hostSelf() as number;
  const out = [0];
  // MACH_PORT_RIGHT_SEND is 0; this read's own reference is let go after it.
  const result = references(task, host, 0, out) as number;
  deallocate(task, host);
  if (result !== 0) throw new Error(`mach_port_get_refs answered ${result}`);
  return (out[0] ?? 0) - 1;
}

// INF-16346: the kernel's own answers are what vm_stat and sysctl print on
// this Mac, read near-simultaneously, so the app may stop starting them.
describe.runIf(process.platform === "darwin")("the Mac's native memory reading", () => {
  it("reads the inactive and speculative pages, pressure and swap the commands print", async () => {
    const native = macNativeMemory();
    expect(native).not.toBeNull();
    const pageBytes = Number(run("/usr/sbin/sysctl", ["-n", "vm.pagesize"]));
    for (let round = 0; round < 3; round++) {
      const before = commands();
      const pages = await native?.pages();
      const pressure = await native?.pressure();
      const swap = await native?.swapUsedBytes();
      const after = commands();
      if (!pages || !before.pages || !after.pages) throw new Error("a page read answered nothing");
      const slack = SLACK_PAGES * pageBytes;
      const seen = JSON.stringify({ pages, before, after });
      expect(
        between(pages.inactiveBytes, before.pages.inactiveBytes, after.pages.inactiveBytes, slack),
        seen,
      ).toBe(true);
      expect(
        between(
          pages.speculativeBytes,
          before.pages.speculativeBytes,
          after.pages.speculativeBytes,
          slack,
        ),
        seen,
      ).toBe(true);
      expect([before.pressure, after.pressure]).toContain(pressure);
      if (swap === undefined || before.swap === undefined || after.swap === undefined) {
        throw new Error("a swap read answered nothing");
      }
      expect(
        between(swap, before.swap, after.swap, SWAP_ROUNDING_BYTES + slack),
        JSON.stringify({ swap, before, after }),
      ).toBe(true);
    }
  });

  it("lets go of every host port reference it takes", async () => {
    const native = macNativeMemory();
    await native?.pages();
    const held = hostSendReferences();
    for (let read = 0; read < 50; read++) expect(await native?.pages()).not.toBeNull();
    expect(hostSendReferences()).toBe(held);
  });
});
