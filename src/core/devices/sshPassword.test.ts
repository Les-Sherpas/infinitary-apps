import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { isolatedRoute, passwordMethods, passwordSshOptions, placeOwnKey } from "./sshPassword";

/**
 * The password, once (docs/devices.md): which way a Mac takes a password,
 * read from SSH's own note after a refused key, and the one run that types
 * it. The run itself, against a throwaway SSH server, is
 * `remoteLoginPassword.test.ts`.
 */
describe("the password, once", () => {
  it("reads which password methods the Mac offered after it refused the key", () => {
    const said = (methods: string) =>
      `debug1: Authentications that can continue: publickey\ndebug1: Next authentication method: publickey\ndebug1: Authentications that can continue: ${methods}\nsam@mini.local: Permission denied (${methods}).\n`;
    expect(passwordMethods(said("publickey,password,keyboard-interactive"))).toEqual([
      "password",
      "keyboard-interactive",
    ]);
    expect(passwordMethods(said("publickey,keyboard-interactive"))).toEqual([
      "keyboard-interactive",
    ]);
    expect(passwordMethods(said("publickey"))).toEqual([]);
    expect(
      passwordMethods("ssh: connect to host mini.local port 22: Connection refused"),
    ).toBeNull();
  });

  it("types it with one method, once, and offers no key or agent, on a connection of its own", () => {
    const options = passwordSshOptions(["password", "keyboard-interactive"]);
    expect(options).toContain("BatchMode=no");
    expect(options).not.toContain("BatchMode=yes");
    for (const narrowed of [
      "PreferredAuthentications=password",
      "NumberOfPasswordPrompts=1",
      "PubkeyAuthentication=no",
      "IdentityAgent=none",
      "ControlPath=none",
      "ForwardAgent=no",
    ])
      expect(options).toContain(narrowed);
    // With no route of the person's own, it reaches the address directly.
    expect(options).toContain("ProxyCommand=none");
    expect(options).toContain("ProxyJump=none");
    // With one, that route is the run's own and `none` does not take it away.
    const routed = passwordSshOptions(["password"], ["-o", "ProxyCommand=helper"]);
    expect(routed).toContain("ProxyCommand=helper");
    expect(routed).not.toContain("ProxyCommand=none");
    expect(passwordSshOptions(["keyboard-interactive"])).toContain(
      "PreferredAuthentications=keyboard-interactive",
    );
  });

  it("refuses a route it cannot start apart from the password, and keeps one it can", async () => {
    const folder = scratchDir("infinitary-route-");
    const said = (lines: string) => {
      const program = join(folder, `ssh-${Math.abs(lines.length)}`);
      writeFileSync(
        program,
        `#!/bin/sh\ncat <<'EOF'\nhostname worker.example.test\nport 22\n${lines}\nEOF\n`,
      );
      chmodSync(program, 0o755);
      return { program, args: [] };
    };
    // A jump host named like an option would be read as one by the helper's SSH.
    expect(await isolatedRoute(said("proxyjump -oProxyCommand=evil"), "sam@worker")).toEqual({
      unsafe: true,
    });
    expect(await isolatedRoute(said("proxyjump a.test,,b.test"), "sam@worker")).toEqual({
      unsafe: true,
    });
    const jumped = await isolatedRoute(said("proxyjump sam@a.test:2222,b.test"), "sam@worker");
    if ("unsafe" in jumped) throw new Error("Refused.");
    expect(jumped.options.join(" ")).toContain("'-J' 'sam@a.test:2222' '--' 'b.test'");
    const direct = await isolatedRoute(said("proxyjump none\nproxycommand none"), "sam@worker");
    expect(direct).toEqual({ options: ["-o", "ProxyCommand=none", "-o", "ProxyJump=none"] });
  });

  it("writes the password only once SSH has said the remembered key matched, whoever else asks for it first", async () => {
    const folder = scratchDir("infinitary-asked-");
    const alias = "fm0123456789abcdef";
    const invented = "invented-pw-9d2e";
    // An SSH that lets its askpass ask before it says anything of the key, as a command
    // of the person's settings does, and says the match only when told to.
    const program = (name: string, matched: boolean) => {
      const path = join(folder, name);
      const heard = join(folder, `${name}.heard`);
      writeFileSync(
        path,
        [
          "#!/bin/sh",
          matched
            ? `echo "debug1: Host '${alias}' is known and matches the ED25519 host key." >&2`
            : "",
          `"$SSH_ASKPASS" 'the password: ' > ${heard}`,
          "echo 'sam@mini.local: Permission denied (password).' >&2",
          "exit 255",
          "",
        ].join("\n"),
      );
      chmodSync(path, 0o755);
      return { ssh: { program: path, args: [] }, heard };
    };
    const run = async (name: string, matched: boolean) => {
      const { ssh, heard } = program(name, matched);
      const password = Buffer.from(invented);
      const outcome = await placeOwnKey({
        ssh,
        address: "sam@mini.local",
        trusted: ["-o", `HostKeyAlias=${alias}`],
        methods: ["password"],
        publicLine: "ssh-ed25519 AAAA infinitary",
        password,
        // An askpass nobody answers waits on its input until the run is stopped.
        timeoutMs: 1_000,
      });
      return { outcome, password, heard: existsSync(heard) ? readFileSync(heard, "utf8") : "" };
    };
    const unmatched = await run("unmatched", false);
    expect(unmatched.heard).toBe("");
    expect(unmatched.password.every((byte) => byte === 0)).toBe(true);
    const matched = await run("matched", true);
    expect(matched.heard).toBe(`${invented}\n`);
    expect(matched.outcome).toBe("wrong");
  });
});
