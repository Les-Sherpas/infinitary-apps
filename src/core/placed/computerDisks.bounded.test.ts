import { computerResourcesSchema, panelComputerResources } from "@shared/resources";
import { expect, it } from "vitest";
import { ComputerResources } from "./computerResources";
import type { VolumeRead, VolumeSpace } from "./diskVolumes";
import { DiskWatch } from "./diskWatch";
import { WorkDevices } from "./workDevices";

// The approved Computers panel shows only known disks, never paths or zero for missing space.
// Its two observed capacities are rounded to tenths of a GiB in the plan.
const gib = (value: number) => Math.round(value * 1024 ** 3);
const startup = { name: "Startup disk", freeBytes: gib(67), totalBytes: gib(926.4) };
const storage = { name: "Storage", freeBytes: gib(1555.5), totalBytes: gib(1862) };
const system: VolumeSpace = {
  device: 1n,
  mountIdentity: "a".repeat(64),
  volumeIdentity: "b".repeat(64),
  location: { kind: "app-data" },
  diskName: { kind: "startup" },
  freeBytes: startup.freeBytes,
  totalBytes: startup.totalBytes,
};
const external: VolumeSpace = {
  device: 2n,
  mountIdentity: "c".repeat(64),
  volumeIdentity: "d".repeat(64),
  location: { kind: "work-area" },
  diskName: { kind: "named", name: storage.name },
  freeBytes: storage.freeBytes,
  totalBytes: storage.totalBytes,
};

it("projects just the current startup and working-copy disks through the resource and panel contracts", async () => {
  const watch = new DiskWatch({ roots: [], tasks: () => [] });
  let sequence = 0;
  let space: VolumeRead | undefined;
  const receiver = new ComputerResources({
    work: new WorkDevices(),
    local: {
      read: async () => ({
        status: "sampled",
        epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
        sequence: ++sequence,
        sampleMs: 250,
        cpu: { logicalCpus: 14, idleFraction: 0.59 },
        memory: { totalBytes: gib(64), freeBytes: gib(20) },
        ...(space
          ? {
              disk: watch.observe(space, [], sequence * 2000, sequence, {
                processes: [],
                owners: new Map(),
              }),
            }
          : {}),
      }),
    },
  });
  async function check(expected: (typeof startup)[]) {
    const reading = await receiver.refresh(null);
    const view = computerResourcesSchema.parse({
      computers: [{ computerId: null, label: "Home", reading }],
    });
    for (const result of [view, panelComputerResources(view)]) {
      const row = result.computers[0]?.reading;
      expect(row?.status).toBe("fresh");
      if (row?.status === "fresh")
        expect(row.disks).toStrictEqual(expected.length ? expected : undefined);
    }
  }
  try {
    // An older sampler has no disk field at all.
    await check([]);
    for (const boot of [true, false]) {
      for (const other of [
        external,
        { ...external, diskName: { kind: "named", name: "/Volumes/Storage" } } as const,
        undefined,
      ]) {
        for (const copies of [0, 1, 2]) {
          space = {
            incomplete: !boot || !other,
            volumes: [...(boot ? [system] : []), ...(other ? [other] : [])],
            placed: Array.from({ length: other ? copies : 0 }, (_, index) => ({
              location: { kind: "task-root", root: "working-copy", taskId: `work-${index}` },
              mountIdentity: external.mountIdentity,
            })),
          };
          await check([
            ...(boot ? [startup] : []),
            ...(other === external && copies ? [storage] : []),
          ]);
        }
      }
    }
  } finally {
    receiver.dispose();
  }
});
