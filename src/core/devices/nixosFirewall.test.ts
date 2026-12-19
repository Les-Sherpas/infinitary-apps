import { CONNECTION_PORT } from "@shared/connection";
import type { DeviceFirewall } from "@shared/devices";
import { describe, expect, it } from "vitest";
import {
  NIXOS_SCENARIOS,
  type NixosMachine,
  nixosMachine,
} from "../../../tests/fixtures/nixos-firewall/machines";
import { type FirewallLook, type FirewallRun, firewallKeepsOut, nixosRulesTake } from "./firewall";

/**
 * Outside issue #2005: on NixOS with its firewall on, the home said its port
 * may be closed although `networking.firewall.allowedTCPPorts = [ 47623 ];`,
 * the very line the notice asks for, lets it in; and with the nftables
 * backend it said nothing while the port was closed (docs/devices.md, "A
 * home's firewall"). Each scenario is a NixOS computer as nixpkgs generates
 * it (tests/fixtures/nixos-firewall/README.md): its unit and the store file
 * its ExecStart names, read here through `firewallKeepsOut`; farHome.test.ts
 * runs the far computer's own shell lines over the same computers.
 */

const SYSTEMCTL = "/run/current-system/sw/bin/systemctl";
const NOTICE: DeviceFirewall = { name: "nixos", port: CONNECTION_PORT };

/** What a user on that computer reads; `cat: false` is a systemctl that will not print units. */
function lookAt(box: NixosMachine, opts: { cat?: boolean; files?: boolean } = {}): FirewallLook {
  const unitFile = `/etc/systemd/system/${box.unit}`;
  const run: FirewallRun = async (program, args) => {
    if (program !== SYSTEMCTL) return { ok: false, output: "" };
    const [verb, ...rest] = args;
    const unit = rest.at(-1);
    if (verb === "is-active") return { ok: unit === box.unit, output: "" };
    if (verb === "cat" && unit === box.unit && opts.cat !== false)
      return { ok: true, output: `# ${unitFile}\n${box.text}`.trim() };
    return { ok: false, output: "" };
  };
  return {
    port: CONNECTION_PORT,
    run,
    which: (name) => (name === "systemctl" ? SYSTEMCTL : undefined),
    exists: (path) => path === "/etc/NIXOS",
    readFile: (path) => {
      if (path === unitFile) return box.text;
      return opts.files === false ? null : (box.files.get(path) ?? null);
    },
  };
}

describe("#2005: NixOS's own firewall at the connection's port", () => {
  for (const { name, accepted } of NIXOS_SCENARIOS)
    it(`${name}: ${accepted ? "no notice" : "the notice"}`, async () => {
      expect(await firewallKeepsOut(lookAt(nixosMachine(name)))).toEqual(accepted ? null : NOTICE);
    });

  it("reads the unit file NixOS links where systemctl will not print it", async () => {
    expect(await firewallKeepsOut(lookAt(nixosMachine("ipt-open"), { cat: false }))).toBeNull();
    expect(await firewallKeepsOut(lookAt(nixosMachine("nft-closed"), { cat: false }))).toEqual(
      NOTICE,
    );
  });

  it("keeps the notice while firewall.service runs a start script it cannot read", async () => {
    expect(await firewallKeepsOut(lookAt(nixosMachine("ipt-open"), { files: false }))).toEqual(
      NOTICE,
    );
  });

  it("says nothing of an nftables service whose rules it cannot read as NixOS's own", async () => {
    expect(await firewallKeepsOut(lookAt(nixosMachine("nft-closed"), { files: false }))).toBeNull();
    expect(
      nixosRulesTake(
        "table inet filter {\n  chain input {\n    tcp dport { 47623 } accept\n  }\n}\n",
        CONNECTION_PORT,
      ),
    ).toBe(false);
  });
});
