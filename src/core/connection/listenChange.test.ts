import { describe, expect, it } from "vitest";
import { cameThrough, listenChange } from "./listenChange";

// The captain's ask: when this Mac gains or loses an address, close only the
// links that used an address that went away; a new pairing key still closes
// every link. The addresses are a Mac's on a home network: loopback, Wi-Fi,
// and the bridge a virtual machine's start adds.
const LOOPBACK = "127.0.0.1";
const WIFI = "192.168.1.20";
const VM_BRIDGE = "192.168.64.1";

describe("listenChange", () => {
  it("keeps every listener when a virtual machine adds an address", () => {
    expect(
      listenChange(
        { addresses: [LOOPBACK, WIFI], identity: "" },
        { addresses: [LOOPBACK, WIFI, VM_BRIDGE], identity: "" },
      ),
    ).toEqual({ keep: [LOOPBACK, WIFI], close: [], open: [VM_BRIDGE] });
  });

  it("closes only the listener on an address that went away", () => {
    expect(
      listenChange(
        { addresses: [LOOPBACK, WIFI, VM_BRIDGE], identity: "" },
        { addresses: [LOOPBACK, WIFI], identity: "" },
      ),
    ).toEqual({ keep: [LOOPBACK, WIFI], close: [VM_BRIDGE], open: [] });
  });

  it("closes every listener under a new key, even on the same addresses", () => {
    expect(
      listenChange(
        { addresses: [LOOPBACK, WIFI], identity: "" },
        { addresses: [LOOPBACK, WIFI], identity: "reset:9f2c" },
      ),
    ).toEqual({ keep: [], close: [LOOPBACK, WIFI], open: [LOOPBACK, WIFI] });
  });

  it("opens every address on the first listen", () => {
    expect(listenChange(null, { addresses: [LOOPBACK, WIFI], identity: "" })).toEqual({
      keep: [],
      close: [],
      open: [LOOPBACK, WIFI],
    });
  });
});

describe("cameThrough", () => {
  it("knows a socket by the address it came in on, as IPv4 mapped into IPv6 too", () => {
    expect(cameThrough(WIFI, [LOOPBACK, WIFI])).toBe(true);
    expect(cameThrough(`::ffff:${WIFI}`, [LOOPBACK, WIFI])).toBe(true);
    expect(cameThrough(VM_BRIDGE, [LOOPBACK, WIFI])).toBe(false);
  });

  it("counts a socket that does not say where it came in as on none", () => {
    expect(cameThrough(undefined, [LOOPBACK, WIFI])).toBe(false);
  });
});

// Rule: a device's link closes exactly when the address it came in on went
// away or the key changed. Bounded check: every pair of address sets drawn
// from four addresses (loopback, Wi-Fi, Ethernet, a VM bridge), under the same
// key and a new one, and a device on each of the four.
describe("listenChange, every pair of address sets up to four addresses", () => {
  const ALL = [LOOPBACK, WIFI, "10.0.0.7", VM_BRIDGE];
  const subsets = Array.from({ length: 1 << ALL.length }, (_, bits) =>
    ALL.filter((_, at) => bits & (1 << at)),
  );
  it("keeps a device's link only when its address stays under the same key", () => {
    let cases = 0;
    for (const before of subsets)
      for (const after of subsets)
        for (const rekeyed of [false, true]) {
          const change = listenChange(
            { addresses: before, identity: "" },
            { addresses: after, identity: rekeyed ? "reset:9f2c" : "" },
          );
          for (const device of before) {
            const stays = !rekeyed && after.includes(device);
            expect(cameThrough(device, change.keep)).toBe(stays);
            expect(change.close.includes(device)).toBe(!stays);
          }
          for (const address of after)
            expect(change.open.includes(address)).toBe(rekeyed || !before.includes(address));
          cases++;
        }
    expect(cases).toBe(16 * 16 * 2);
  });
});
