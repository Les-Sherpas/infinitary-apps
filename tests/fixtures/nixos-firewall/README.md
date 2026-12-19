# NixOS firewall fixtures

What a NixOS computer with its own firewall keeps where any user may read it, as nixpkgs `nixos-26.11` (d33083e70a19) generates it; `nixos-unstable` (23bf3288d87f) gives the same scripts.
Each scenario has its unit (`<name>.unit`, the text `/etc/systemd/system/<unit>` links to) and the file its `ExecStart` names: the iptables backend's `firewall-start` script, or the nftables backend's rules file.

| Scenario | Configuration | Port 47623 from the local network |
| --- | --- | --- |
| `ipt-open` | `networking.firewall.allowedTCPPorts = [ 47623 ];` | accepted |
| `ipt-closed` | the firewall on, no port | dropped |
| `ipt-range` | `allowedTCPPortRanges = [ { from = 47000; to = 48000; } ];` | accepted |
| `ipt-iface` | `interfaces.tailscale0.allowedTCPPorts = [ 47623 ];` | dropped |
| `ipt-trusted` | `trustedInterfaces = [ "tailscale0" ];` | dropped |
| `nft-open` | `networking.nftables.enable = true;` and the port | accepted |
| `nft-closed` | `networking.nftables.enable = true;`, no port | dropped |

`sh generate.sh <nixpkgs tree> <folder>` writes them again with `nix-instantiate --readonly-mode` over `nixos-fw.nix`, building nothing; it needs `nix-instantiate`, `jq` and `awk`.
