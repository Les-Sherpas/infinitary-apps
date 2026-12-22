import { describe, expect, it } from "vitest";
import {
  macPagesFromVmStatistics,
  macPressureFromLevel,
  macPressureLevelFrom,
  macSwapFromXswUsage,
} from "./macMemoryNative";

/**
 * INF-16346: one HOST_VM_INFO64 answer (38 `natural_t`s, page size 16384)
 * and one vm.swapusage answer on the Mac mini, read just before `vm_stat`
 * printed "Pages inactive: 1052990." and "Pages speculative: 786." and
 * `sysctl -n vm.swapusage` printed "total = 7168.00M  used = 5589.50M".
 */
const STATISTICS = Buffer.from(
  "cf6201000b1b1000161110008a010700341316541a0000006054fa1501000000ccfc038a0000000088b70000000000005c425ad033000000291b7bf10300000000000000000000003c3d824400000000d3a70b0500000000af00000012030000d4d02c7b0000000001d04cee000000002bb59b0000000000f1d7f8010000000053b9160000000000879a0800ac94170003c8280000000000",
  "hex",
);
const SWAP_USAGE = Buffer.from(
  "000000c0010000000000a862000000000000585d010000000040000001000000",
  "hex",
);

describe("the Mac's memory facts from the kernel's own answers (INF-16346)", () => {
  it("reads the inactive and speculative pages vm_stat prints, in bytes", () => {
    expect(macPagesFromVmStatistics(STATISTICS, 38, 16_384)).toEqual({
      inactiveBytes: 1_052_950 * 16_384,
      speculativeBytes: 786 * 16_384,
    });
  });

  it("reads swap in use in bytes, the 5589.50M sysctl rounds", () => {
    expect(macSwapFromXswUsage(SWAP_USAGE, 32)).toBe(5_861_015_552);
  });

  it("reads the pressure levels sysctl prints, any other positive level as critical", () => {
    const level = Buffer.alloc(4);
    level.writeInt32LE(1);
    expect(macPressureLevelFrom(level, 4)).toBe(1);
    expect(macPressureFromLevel(1)).toBe("normal");
    expect(macPressureFromLevel(2)).toBe("warning");
    expect(macPressureFromLevel(4)).toBe("critical");
    expect(macPressureFromLevel(8)).toBe("critical");
    expect(macPressureFromLevel(0)).toBeNull();
    expect(macPressureFromLevel(-1)).toBeNull();
  });

  it("answers nothing for an answer too short to hold both page counts", () => {
    expect(macPagesFromVmStatistics(STATISTICS, 23, 16_384)).toBeNull();
    expect(macPagesFromVmStatistics(STATISTICS.subarray(0, 88), 24, 16_384)).toBeNull();
  });

  it("answers nothing for a page size no Mac has", () => {
    for (const pageSize of [0, 3_000, 2_048, 24_576, 2 * 1024 * 1024, Number.NaN]) {
      expect(macPagesFromVmStatistics(STATISTICS, 38, pageSize)).toBeNull();
    }
    expect(macPagesFromVmStatistics(STATISTICS, 38, 4_096)).toEqual({
      inactiveBytes: 1_052_950 * 4_096,
      speculativeBytes: 786 * 4_096,
    });
  });

  it("answers nothing for a swap answer of another size or using more than its total", () => {
    expect(macSwapFromXswUsage(SWAP_USAGE, 24)).toBeUndefined();
    expect(macSwapFromXswUsage(SWAP_USAGE.subarray(0, 24), 32)).toBeUndefined();
    const overfull = Buffer.from(SWAP_USAGE);
    overfull.writeBigUInt64LE(5_861_015_551n, 0);
    expect(macSwapFromXswUsage(overfull, 32)).toBeUndefined();
  });

  it("answers no pressure level for an answer of another size", () => {
    expect(macPressureLevelFrom(Buffer.alloc(8), 8)).toBeUndefined();
    expect(macPressureLevelFrom(Buffer.alloc(2), 4)).toBeUndefined();
  });
});
