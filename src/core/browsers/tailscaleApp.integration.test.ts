import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import {
  fetchCertificate,
  keptCertificate,
  readTailscaleApp,
  tailscaleAppCommand,
} from "./tailscaleApp";

/**
 * How the browser door reads the Tailscale app, from the approved plan for
 * opening the first mate in a browser: it serves the app's certificate for the
 * computer's own name (`Self.DNSName`, listed in `CertDomains`), and with no
 * such name it serves nothing at Tailscale and Settings says what to turn on.
 * A shell script stands in for the Tailscale app's command line.
 */

const NAME = "studio-mac.tail4f2a9c.ts.net";

/** `tailscale status --json` as the Tailscale app 1.98 writes it, cut to the fields the door reads and a few beside them. */
function status(overrides: { backend?: string; certDomains?: string[] | null } = {}) {
  return JSON.stringify({
    Version: "1.98.10-t1a2b3c4d",
    BackendState: overrides.backend ?? "Running",
    TailscaleIPs: ["100.101.102.103", "fd7a:115c:a1e0::1"],
    Self: {
      ID: "nAbCdEf1CNTRL",
      HostName: "studio-mac",
      DNSName: `${NAME}.`,
      OS: "macOS",
      TailscaleIPs: ["100.101.102.103", "fd7a:115c:a1e0::1"],
      Online: true,
    },
    MagicDNSSuffix: "tail4f2a9c.ts.net",
    CertDomains: overrides.certDomains === undefined ? [NAME] : overrides.certDomains,
  });
}

function standIn(script: string): string {
  const dir = scratchDir("tailscale-app-");
  const path = join(dir, "tailscale");
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

function answering(json: string): string {
  const dir = scratchDir("tailscale-status-");
  writeFileSync(join(dir, "status.json"), json);
  return standIn(`[ "$1" = status ] && cat '${join(dir, "status.json")}'`);
}

describe.skipIf(process.platform === "win32")("the Tailscale app's reading", () => {
  it("reads the computer's name and addresses when Tailscale gets it a certificate", async () => {
    expect(await readTailscaleApp(answering(status()))).toEqual({
      state: "ready",
      name: NAME,
      addresses: ["100.101.102.103", "fd7a:115c:a1e0::1"],
    });
  });

  it("says no certificates when HTTPS is off on the network", async () => {
    expect(await readTailscaleApp(answering(status({ certDomains: null })))).toEqual({
      state: "no-certificates",
    });
    expect(
      await readTailscaleApp(answering(status({ certDomains: ["other.tail4f2a9c.ts.net"] }))),
    ).toEqual({ state: "no-certificates" });
  });

  it("reads no app when none is installed, it is stopped or it answers nothing", async () => {
    expect(await readTailscaleApp(null)).toEqual({ state: "none" });
    expect(await readTailscaleApp(answering(status({ backend: "Stopped" })))).toEqual({
      state: "none",
    });
    expect(await readTailscaleApp(standIn("echo 'failed to connect' >&2; exit 1"))).toEqual({
      state: "none",
    });
  });

  it("lets an unpackaged run name its stand-in, or no app", () => {
    expect(tailscaleAppCommand(false, { INFINITARY_TAILSCALE_APP_BIN: "none" })).toBeNull();
    expect(tailscaleAppCommand(false, { INFINITARY_TAILSCALE_APP_BIN: "/opt/stand-in" })).toBe(
      "/opt/stand-in",
    );
    expect(
      tailscaleAppCommand(true, { INFINITARY_TAILSCALE_APP_BIN: "none" }, "freebsd"),
    ).toBeNull();
  });

  it("keeps the certificate Tailscale writes to standard output, its key only the owner reads", async () => {
    const made = scratchDir("tailscale-cert-");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-keyout",
        "key.pem",
        "-out",
        "cert.pem",
        "-days",
        "90",
        "-subj",
        `/CN=${NAME}`,
        "-addext",
        `subjectAltName=DNS:${NAME}`,
      ],
      { cwd: made, env: { ...hostEnv(), HOME: made }, stdio: "pipe" },
    );
    // `tailscale cert --cert-file - --key-file -` writes the certificate, then the key.
    const command = standIn(
      `[ "$1" = cert ] && [ "$6" = '${NAME}' ] && cat '${join(made, "cert.pem")}' '${join(made, "key.pem")}'`,
    );
    const kept = scratchDir("tailscale-kept-");
    const certificate = await fetchCertificate(command, NAME, kept);
    expect(certificate.cert).toBe(readFileSync(join(made, "cert.pem"), "utf8"));
    expect(certificate.key).toBe(readFileSync(join(made, "key.pem"), "utf8"));
    expect(statSync(join(kept, "tailscale-key.pem")).mode & 0o077).toBe(0);
    expect(keptCertificate(kept, NAME)?.validTo).toBe(certificate.validTo);
    expect(keptCertificate(kept, "other.tail4f2a9c.ts.net")).toBeNull();
    expect(keptCertificate(kept, NAME, certificate.validTo)).toBeNull();
  });
});
