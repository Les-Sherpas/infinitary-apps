import { execFile, execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  NIXOS_SCENARIOS,
  type NixosMachine,
  nixosMachine,
} from "../../../tests/fixtures/nixos-firewall/machines";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { FIREWALL, HOME_ACCOUNT, MAKE_ACCOUNT, readHomeStarted } from "./farHome";

/**
 * MAKE_ACCOUNT as root runs it after a root sign-in on Linux (docs/devices.md,
 * "Setting the first mate up from a first launch"), under each POSIX shell
 * this computer has. The account tools are stand-ins: `su` runs the command
 * without changing user, so what it proves is which steps run and as whom
 * they are asked to run, never the system's own permission checks.
 */

const SHELLS = ["/bin/sh", "/bin/dash"].filter((shell) => existsSync(shell));
const KEYS = ["ssh-ed25519 AAAAone root@laptop", "ssh-ed25519 AAAAtwo root@phone"];

function computer(accountHome: string) {
  const dir = scratchDir("infinitary-make-account-");
  const bin = join(dir, "bin");
  const root = join(dir, "root");
  mkdirSync(bin);
  mkdirSync(join(root, ".ssh"), { recursive: true });
  writeFileSync(join(root, ".ssh", "authorized_keys"), `${KEYS.join("\n")}\n`);
  const calls = join(dir, "calls");
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${calls}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  tool("id", "exit 0");
  tool("useradd", "exit 0");
  tool("getent", `printf '%s\\n' "$2:x:1001:1001::${accountHome}:/bin/sh"`);
  tool("loginctl", "exit 0");
  // su -s SHELL USER -c COMMAND ARG0 ARGS..., as util-linux and BusyBox take it.
  tool("su", 'shift 2; shift; shift; exec /bin/sh -c "$@"');
  return { dir, bin, root, calls };
}

function makeAccount(shell: string, at: ReturnType<typeof computer>) {
  return new Promise<{ code: number; stdout: string }>((resolve) => {
    execFile(
      shell,
      ["-c", MAKE_ACCOUNT, "firstmate", HOME_ACCOUNT],
      { env: { PATH: `${at.bin}:/usr/bin:/bin`, HOME: at.root }, timeout: 10_000 },
      (error, stdout) => {
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
        resolve({ code, stdout });
      },
    );
  });
}

const calls = (at: ReturnType<typeof computer>) =>
  existsSync(at.calls) ? readFileSync(at.calls, "utf8") : "";

describe.each(SHELLS)("making the infinitary account under %s", (shell) => {
  it("stops before writing any key when the account has no home folder", async () => {
    const at = computer("");
    const made = await makeAccount(shell, at);
    expect(made.code).toBe(7);
    expect(made.stdout).not.toContain("infinitary:account=");
    expect(calls(at)).not.toContain("su ");
  });

  it("adds root's keys as the account, once each, and keeps those already there", async () => {
    const home = join(scratchDir("infinitary-account-home-"), "infinitary");
    mkdirSync(join(home, ".ssh"), { recursive: true });
    writeFileSync(join(home, ".ssh", "authorized_keys"), `${KEYS[0]}\nssh-ed25519 AAAAown\n`);
    const at = computer(home);
    expect(await makeAccount(shell, at)).toEqual({
      code: 0,
      stdout: "infinitary:account=infinitary\n",
    });
    expect(await makeAccount(shell, at)).toMatchObject({ code: 0 });
    expect(calls(at)).toContain(`su -s /bin/sh ${HOME_ACCOUNT} -c `);
    expect(readFileSync(join(home, ".ssh", "authorized_keys"), "utf8")).toBe(
      `${KEYS[0]}\nssh-ed25519 AAAAown\n${KEYS[1]}\n`,
    );
    expect(statSync(join(home, ".ssh")).mode & 0o777).toBe(0o700);
    expect(statSync(join(home, ".ssh", "authorized_keys")).mode & 0o777).toBe(0o600);
  });
});

const TOOLS = ["awk", "grep", "head", "cat"];

/**
 * The far computer's firewall lines (`FIREWALL` in HOME_START), run by a real
 * shell with only its own tools on PATH and a stand-in systemctl. The store
 * and `/etc/NIXOS` move into a scratch folder, since this computer has neither.
 * Outside issue #2005: the computers are nixpkgs' own output
 * (tests/fixtures/nixos-firewall), and each answer is what a device dialing
 * the port from the local network gets.
 */
function farFirewall(shell: string, box: NixosMachine): Promise<string | null> {
  const dir = scratchDir("infinitary-nixos-firewall-");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  for (const tool of TOOLS)
    symlinkSync(
      execFileSync("/bin/sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim(),
      join(bin, tool),
    );
  for (const [path, text] of box.files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  writeFileSync(
    join(dir, "unit"),
    `# /etc/systemd/system/${box.unit}\n${box.text.replaceAll("/nix/store/", `${dir}/nix/store/`)}`,
  );
  writeFileSync(join(dir, "NIXOS"), "");
  writeFileSync(
    join(bin, "systemctl"),
    [
      "#!/bin/sh",
      `case "$1" in`,
      `  is-active) [ "$3" = ${box.unit} ] ;;`,
      `  cat) [ "$2" = ${box.unit} ] && cat '${dir}/unit' ;;`,
      "  *) exit 1 ;;",
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "systemctl"), 0o755);
  const script = FIREWALL.join("\n")
    .replaceAll("/etc/NIXOS", join(dir, "NIXOS"))
    .replaceAll("/etc/ufw/ufw.conf", join(dir, "no-ufw.conf"));
  return new Promise((resolve, reject) => {
    execFile(shell, ["-c", script], { env: { PATH: bin }, timeout: 10_000 }, (error, stdout) =>
      error ? reject(error) : resolve(readHomeStarted(stdout).firewall ?? null),
    );
  });
}

describe.each(SHELLS)("#2005: the far computer's NixOS firewall lines under %s", (shell) => {
  for (const { name, accepted } of NIXOS_SCENARIOS)
    it(`${name}: ${accepted ? "no notice" : "the notice"}`, async () => {
      expect(await farFirewall(shell, nixosMachine(name))).toBe(accepted ? null : "nixos");
    });
});
