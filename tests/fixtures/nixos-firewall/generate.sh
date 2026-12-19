#!/bin/sh
# Writes each scenario's unit and its firewall-start script or nftables rules
# file, as nixpkgs generates them, building nothing and writing nothing to the
# Nix store. Usage: generate.sh NIXPKGS OUT (NIXPKGS: an unpacked nixpkgs tree).
N="$1"; OUT="$2"; HERE="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$OUT"
run() {
  name="$1"; backend="$2"; ports="$3"; extra="$4"; traced="$5"
  nix-instantiate --readonly-mode --eval --strict --json "$HERE/nixos-fw.nix" \
    --argstr nixpkgs "$N" --argstr backend "$backend" --arg ports "$ports" --arg extra "$extra" \
    2> "$OUT/$name.err" | jq -j '.firewallUnit // .nftablesUnit' > "$OUT/$name.unit"
  awk -v n="$traced" '$0 == "trace: BEGIN " n {on=1; next} $0 == "END " n {on=0} on' "$OUT/$name.err" > "$OUT/$name.$traced"
  rm -f "$OUT/$name.err"
}
run ipt-open iptables '[ 47623 ]' '{ }' firewall-start
run ipt-closed iptables '[ ]' '{ }' firewall-start
run ipt-range iptables '[ ]' '{ networking.firewall.allowedTCPPortRanges = [ { from = 47000; to = 48000; } ]; }' firewall-start
run ipt-iface iptables '[ ]' '{ networking.firewall.interfaces.tailscale0.allowedTCPPorts = [ 47623 ]; }' firewall-start
run ipt-trusted iptables '[ ]' '{ networking.firewall.trustedInterfaces = [ "tailscale0" ]; }' firewall-start
run nft-open nftables '[ 47623 ]' '{ }' nftables-rules
run nft-closed nftables '[ ]' '{ }' nftables-rules
