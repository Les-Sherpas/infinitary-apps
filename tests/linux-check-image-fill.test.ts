import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { scratchDir } from "./helpers/scratchDirs";

// INF-16590, the captain's package_checks pick (offline-image): a fill downloads what a check installs into an image,
// the check installs from it with nothing left to download, and a fill that fails leaves the last good image.

const FILL = ".github/actions/linux-check-image/fill.sh";
const STORE_CASE = "scripts/linux-store-case.sh";

function stand(root: string, programs: Record<string, string>) {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  return bin;
}

// INF-16777: apt-get --no-download takes only what apt's archives folder holds under apt's own name, so in the
// filled Ubuntu images it refused the package file itself ("Internal Error, Pathname to install is not absolute
// 'infinitary_0.8.21~alpha.247_amd64.deb'", exit 100) after installing every dependency.
it("installs a store case's packages with nothing left to download", () => {
  const root = scratchDir("inf-store-case-");
  const calls = join(root, "calls");
  const installed = join(root, "installed");
  const archives = join(root, "archives");
  mkdirSync(archives);
  writeFileSync(installed, "");
  // The published alpha 247 package, as apt read it in that image: infinitary amd64 0.8.21~alpha.247.
  const deb = join(root, "infinitary-0.8.21-alpha.247-linux-amd64.deb");
  writeFileSync(deb, "the package's own bytes");
  const bin = stand(root, {
    // The image's lists name kwallet6; apt-get records what it installs, as dpkg would, and what the archives
    // folder holds when it installs a package file.
    "apt-cache": '[[ "$3" == kwallet6 ]]',
    "apt-config": "echo \"archives='$ARCHIVES/'\"",
    "apt-get": [
      'echo "apt-get $*" >> "$CALLS"; echo "${@: -1}" >> "$INSTALLED"',
      'if [[ "$*" == *.deb ]]; then ls "$ARCHIVES" >> "$CALLS"; fi',
    ].join("\n"),
    "dpkg-deb":
      'case "$3" in Package) echo infinitary ;; Version) echo 0.8.21~alpha.247 ;; Architecture) echo amd64 ;; esac',
    "dpkg-query": 'grep -qx "${@: -1}" "$INSTALLED" && printf "ii " || printf "un "',
  });
  const result = spawnSync("bash", [STORE_CASE, deb, "kwallet"], {
    encoding: "utf8",
    env: {
      ...hostEnv(),
      PATH: `${bin}:${hostEnv().PATH}`,
      CALLS: calls,
      INSTALLED: installed,
      ARCHIVES: archives,
    },
    timeout: 10_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe("");
  expect(readFileSync(calls, "utf8").trim().split("\n")).toEqual([
    "apt-get install -y --no-download --no-install-recommends kwallet6",
    `apt-get install -y --no-download ${deb}`,
    "infinitary_0.8.21~alpha.247_amd64.deb",
  ]);
  expect(readFileSync(join(archives, "infinitary_0.8.21~alpha.247_amd64.deb"), "utf8")).toBe(
    "the package's own bytes",
  );
  expect(result.stdout).toBe("store: kwallet6\nbefore: kwallet6\nafter: kwallet6\n");
});

function fill(failOn: string | null) {
  const root = scratchDir("inf-fill-");
  const calls = join(root, "calls");
  const packages = join(root, "packages");
  mkdirSync(packages);
  writeFileSync(join(packages, "infinitary.deb"), "");
  const out = join(root, "out", "image.tar");
  const bin = stand(root, {
    // docker pull and run succeed; exec fails on the command FAIL_ON names; save writes the file it is given.
    docker: [
      'echo "docker $*" >> "$CALLS"',
      'if [[ "$1" == exec && -n "$FAIL_ON" && "$*" == *"$FAIL_ON"* ]]; then exit 1; fi',
      'if [[ "$1" == save ]]; then echo image > "$4"; fi',
    ].join("\n"),
  });
  const result = spawnSync("bash", [FILL, "ubuntu", "ubuntu:26.04", packages, out], {
    encoding: "utf8",
    env: {
      ...hostEnv(),
      PATH: `${bin}:${hostEnv().PATH}`,
      CALLS: calls,
      FAIL_ON: failOn ?? "",
      TOOLING: process.cwd(),
    },
    timeout: 20_000,
  });
  expect(result.error).toBeUndefined();
  const made = existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [];
  return { status: result.status, calls: made, written: existsSync(out) };
}

it("downloads the package's dependencies into the image, then saves it", () => {
  const { status, calls, written } = fill(null);
  expect(status).toBe(0);
  expect(written).toBe(true);
  const downloads = calls.filter((call) => call.includes("--download-only"));
  expect(downloads.some((call) => call.includes("infinitary.deb"))).toBe(true);
  const last = calls.map((call) => call.split(" ")[1]);
  expect(last.indexOf("commit")).toBeGreaterThan(last.lastIndexOf("exec"));
  expect(last.indexOf("save")).toBeGreaterThan(last.indexOf("commit"));
});

it("saves nothing when a download fails, so the last good image stays", () => {
  const { status, calls, written } = fill("update -qq");
  expect(status).not.toBe(0);
  expect(written).toBe(false);
  expect(
    calls.some((call) => call.startsWith("docker commit") || call.startsWith("docker save")),
  ).toBe(false);
});
