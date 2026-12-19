import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The NixOS computers in this folder (README.md), as the tests of outside
 * issue #2005 read them: src/core/devices/nixosFirewall.test.ts and
 * src/core/devices/farHome.test.ts.
 */

/** Each scenario and whether a device dialing port 47623 from the local network gets in. */
export const NIXOS_SCENARIOS: { name: string; accepted: boolean }[] = [
  { name: "ipt-open", accepted: true },
  { name: "ipt-closed", accepted: false },
  { name: "ipt-range", accepted: true },
  { name: "ipt-iface", accepted: false },
  { name: "ipt-trusted", accepted: false },
  { name: "nft-open", accepted: true },
  { name: "nft-closed", accepted: false },
];

export type NixosMachine = { unit: string; text: string; files: Map<string, string> };

/** The scenario's NixOS computer: its one firewall unit and the store files that unit starts. */
export function nixosMachine(name: string): NixosMachine {
  const fixture = (suffix: string) => readFileSync(join(__dirname, `${name}.${suffix}`), "utf8");
  const text = fixture("unit");
  const nftables = name.startsWith("nft-");
  const files = new Map<string, string>();
  for (const [, path] of text.matchAll(/^ExecStart=@?(\S+)/gm)) {
    if (!path) continue;
    if (!nftables && path.endsWith("/bin/firewall-start"))
      files.set(path, fixture("firewall-start"));
    if (nftables && path.endsWith("-nftables-rules")) files.set(path, fixture("nftables-rules"));
  }
  return { unit: nftables ? "nftables.service" : "firewall.service", text, files };
}
