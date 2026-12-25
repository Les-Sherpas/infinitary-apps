import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { shellWord } from "./joinCommand";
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

  it("refuses a route it cannot read or start apart from the password, and keeps one it can", async () => {
    const folder = scratchDir("infinitary-route-");
    let made = 0;
    const said = (lines: string, code = 0) => {
      const program = join(folder, `ssh-${++made}`);
      writeFileSync(
        program,
        `#!/bin/sh\ncat <<'EOF'\nhostname worker.example.test\nport 22\n${lines}\nEOF\nexit ${code}\n`,
      );
      chmodSync(program, 0o755);
      return { program, args: [] };
    };
    // A settings file SSH cannot read says nothing of a route, and never means going there directly.
    expect(await isolatedRoute(said("", 255), "sam@worker")).toEqual({ unsafe: true });
    // A jump host named like an option would be read as one by the helper's SSH.
    expect(await isolatedRoute(said("proxyjump -oProxyCommand=evil"), "sam@worker")).toEqual({
      unsafe: true,
    });
    expect(await isolatedRoute(said("proxyjump a.test,,b.test"), "sam@worker")).toEqual({
      unsafe: true,
    });
    // The last hop keeps its user and port.
    const jumped = await isolatedRoute(
      said("proxyjump sam@a.test:2222,kun@b.test:2200"),
      "sam@worker",
    );
    if ("unsafe" in jumped) throw new Error("Refused.");
    const jumpedWords = jumped.options.join(" ");
    expect(jumpedWords).toContain("'-J' 'sam@a.test:2222' '--' 'ssh://kun@b.test:2200'");
    // Only the outer SSH is forced to a stream, as a native jump does; the last hop keeps its own proxy transport.
    expect(jumped.options[1]).not.toContain("ProxyUseFdpass");
    expect(jumped.options.filter((option) => option === "ProxyUseFdpass=no")).toHaveLength(1);
    // A proxy command runs in the shell SSH itself would have used.
    const shell = hostEnv().SHELL || "/bin/sh";
    const commanded = await isolatedRoute(
      said("proxycommand nc -X 5 -x 127.0.0.1:1080 %h %p"),
      "sam@worker",
    );
    if ("unsafe" in commanded) throw new Error("Refused.");
    expect(commanded.options.join(" ")).toContain(
      `${shellWord(shell)} -c 'nc -X 5 -x 127.0.0.1:1080 %h %p'`,
    );
    expect(commanded.options).not.toContain("ProxyUseFdpass=no");
    const direct = await isolatedRoute(said("proxyjump none\nproxycommand none"), "sam@worker");
    expect(direct).toEqual({ options: ["-o", "ProxyCommand=none", "-o", "ProxyJump=none"] });
  });

  it("writes the password only to a request SSH makes after it said the remembered key matched", async () => {
    const folder = scratchDir("infinitary-asked-");
    const alias = "fm0123456789abcdef";
    const invented = "invented-pw-9d2e";
    const pin = `echo "debug1: Host '${alias}' is known and matches the ED25519 host key." >&2`;
    // A command of the settings asks before SSH connects, with SSH's askpass in its environment
    // and nothing on its input.
    const early = `"$SSH_ASKPASS" 'early' </dev/null >/dev/null`;
    // Whatever is written to SSH's input in the next second. A background command of a script
    // reads nothing from it without job control, so the reader takes the pipe from a descriptor.
    const reader = (heard: string) =>
      `: > ${heard}; exec 3<&0; cat <&3 >> ${heard} & P=$!; sleep 1; kill $P`;
    // A request made after the match, whose answer nothing reads: the password then waits in SSH's input.
    const post = `"$SSH_ASKPASS" 'post' </dev/null >/dev/null`;
    const ours = (heard: string) => `"$SSH_ASKPASS" 'the password: ' > ${heard}`;
    const run = async (name: string, body: (heard: string) => string[]) => {
      const path = join(folder, name);
      const heard = join(folder, `${name}.heard`);
      writeFileSync(
        path,
        [
          "#!/bin/sh",
          'case " $* " in *" -G "*) printf \'hostname mini.local\\nport 22\\n\'; exit 0;; esac',
          ...body(heard),
          "echo 'sam@mini.local: Permission denied (password).' >&2",
          "exit 255",
          "",
        ].join("\n"),
      );
      chmodSync(path, 0o755);
      const password = Buffer.from(invented);
      const outcome = await placeOwnKey({
        ssh: { program: path, args: [] },
        address: "sam@mini.local",
        trusted: ["-o", `HostKeyAlias=${alias}`],
        methods: ["password"],
        publicLine: "ssh-ed25519 AAAA infinitary",
        password,
        timeoutMs: 5_000,
      });
      return {
        outcome,
        password,
        started: existsSync(heard),
        heard: existsSync(heard) ? readFileSync(heard, "utf8") : "",
      };
    };
    // A request with no match said at all, and one made before the match said, release nothing.
    const unmatched = await run("unmatched", (heard) => [early, reader(heard)]);
    expect(unmatched.started).toBe(true);
    expect(unmatched.heard).toBe("");
    expect(unmatched.password.every((byte) => byte === 0)).toBe(true);
    const beforeMatch = await run("before", (heard) => [early, pin, reader(heard)]);
    expect(beforeMatch.started).toBe(true);
    expect(beforeMatch.heard).toBe("");
    // The reader does see the input: a request after the match leaves the password for it.
    const control = await run("control", (heard) => [early, pin, post, reader(heard)]);
    expect(control.heard).toBe(`${invented}\n`);
    // SSH's own request after the match is answered, once.
    const matched = await run("matched", (heard) => [early, pin, ours(heard)]);
    expect(matched.heard).toBe(`${invented}\n`);
    expect(matched.outcome).toBe("wrong");
  });
});
