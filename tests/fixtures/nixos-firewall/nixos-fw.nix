# Evaluates a NixOS system's firewall as nixpkgs generates it, building nothing.
# The firewall-start script and the nftables rules file are traced to stderr.
{ nixpkgs, backend, ports, extra ? { } }:
let
  captured = name: text:
    builtins.trace "BEGIN ${name}\n${builtins.unsafeDiscardStringContext text}\nEND ${name}" text;
  sys = import (nixpkgs + "/nixos/lib/eval-config.nix") {
    system = "x86_64-linux";
    modules = [
      ({ ... }: {
        boot.loader.grub.enable = false;
        fileSystems."/" = { device = "/dev/disk/by-label/nixos"; fsType = "ext4"; };
        networking.firewall.enable = true;
        networking.nftables.enable = backend == "nftables";
        networking.firewall.allowedTCPPorts = ports;
        system.stateVersion = "26.11";
        nixpkgs.overlays = [
          (self: super: {
            writeScriptBin = name: text:
              super.writeScriptBin name (if name == "firewall-start" then captured name text else text);
            writeTextFile = args:
              super.writeTextFile (
                if (args.name or "") == "nftables-rules" then args // { text = captured args.name args.text; } else args
              );
          })
        ];
      })
      extra
    ];
  };
  cfg = sys.config;
  svcs = cfg.systemd.services;
  plain = s: builtins.unsafeDiscardStringContext s;
in {
  backend = cfg.networking.firewall.backend;
  services = builtins.filter (n: n == "firewall" || n == "nftables" || n == "firewalld") (builtins.attrNames svcs);
  firewallUnit = if cfg.systemd.units ? "firewall.service" then plain cfg.systemd.units."firewall.service".text else null;
  nftablesUnit = if cfg.systemd.units ? "nftables.service" then plain cfg.systemd.units."nftables.service".text else null;
}
