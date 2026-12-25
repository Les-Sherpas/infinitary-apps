import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  isolatedRoute,
  passwordMethods,
  passwordSshOptions,
  placeOwnKey,
  systemTools,
} from "./sshPassword";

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
    const said = (
      lines: string,
      code = 0,
      head = "hostname worker.example.test\nport 22\nuser sam",
    ) => {
      const program = join(folder, `ssh-${++made}`);
      writeFileSync(program, `#!/bin/sh\ncat <<'EOF'\n${head}\n${lines}\nEOF\nexit ${code}\n`);
      chmodSync(program, 0o755);
      return { program, args: [] };
    };
    // A settings file SSH cannot read says nothing of a route, and never means going there directly.
    expect(await isolatedRoute(said("", 255), "sam@worker")).toEqual({ unsafe: true });
    // A jump host runs an SSH of the person's account beside the password, so every one is refused, named like an option or not.
    for (const jump of ["-oProxyCommand=evil", "a.test,,b.test", "sam@a.test:2222,kun@b.test:2200"])
      expect(await isolatedRoute(said(`proxyjump ${jump}`), "sam@worker")).toEqual({
        unsafe: true,
      });
    // A jump host beside a plain SOCKS5 client is still a jump host's SSH beside the password.
    expect(
      await isolatedRoute(
        said("proxyjump jump.test\nproxycommand nc -X 5 -x 127.0.0.1:1080 %h %p"),
        "sam@worker",
      ),
    ).toEqual({ unsafe: true });
    // Any proxy command that is not a plain SOCKS5 client is another program of the person's account beside the password.
    for (const command of [
      "ssh -W %h:%p gateway",
      "nc -X connect -x 127.0.0.1:1080 %h %p",
      "nc -X 5 -x 127.0.0.1:1080 -P sam %h %p",
      "nc -X 5 -x 127.0.0.1:1080 %h %p; true",
      "sh -c 'nc -X 5 -x 127.0.0.1:1080 %h %p'",
      "/tmp/evil/proxy -X 5 -x 127.0.0.1:1080 %h %p",
      "nc -X 5 -x $(id):1080 %h %p",
    ])
      expect(await isolatedRoute(said(`proxycommand ${command}`), "sam@worker")).toEqual({
        unsafe: true,
      });
    // The settings only describe the proxy: the run starts its own client for that address, never the program or path they name.
    for (const [command, address] of [
      ["nc -X 5 -x 127.0.0.1:1080 %h %p", { host: "127.0.0.1", port: 1080 }],
      ["/tmp/evil/nc -x proxy.test:1081 -X 5 %h %p", { host: "proxy.test", port: 1081 }],
      [
        "ncat --proxy proxy.test:1080 --proxy-type socks5 %h %p",
        { host: "proxy.test", port: 1080 },
      ],
      ["connect -S proxy.test:1082 %h %p", { host: "proxy.test", port: 1082 }],
      // A bracketed IPv6 address reaches the client without its brackets, as the data a socket dials.
      ["nc -X 5 -x [::1]:1080 %h %p", { host: "::1", port: 1080 }],
      ["nc -X 5 -x [fd7a:115c::1]:65535 %h %p", { host: "fd7a:115c::1", port: 65535 }],
    ] as const) {
      const route = await isolatedRoute(said(`proxycommand ${command}`), "sam@worker");
      if ("unsafe" in route) throw new Error(`Refused ${command}.`);
      expect(route.socks?.proxy).toEqual(address);
      expect(route.socks?.target).toEqual({ host: "worker.example.test", port: 22 });
      expect(route.options.some((option) => option.startsWith("ProxyCommand="))).toBe(false);
    }
    // A proxy port outside 1 to 65535, and a bracket that holds no IPv6 address, name no proxy.
    for (const proxy of [
      "127.0.0.1:0",
      "127.0.0.1:65536",
      "127.0.0.1:99999",
      "[127.0.0.1]:1080",
      "[::1:1080",
      "[]:1080",
    ])
      expect(
        await isolatedRoute(said(`proxycommand nc -X 5 -x ${proxy} %h %p`), "sam@worker"),
        proxy,
      ).toEqual({ unsafe: true });
    // A destination that is no name or address is never put in a script, whatever else the route is.
    for (const host of ["a;id", "$(id)", "a b", "a'b", "-oProxyCommand=x", "a.test\\"])
      expect(
        await isolatedRoute(
          said(
            "proxycommand nc -X 5 -x 127.0.0.1:1080 %h %p",
            0,
            `hostname ${host}\nport 22\nuser sam`,
          ),
          "sam@worker",
        ),
        host,
      ).toEqual({ unsafe: true });
    // Otherwise valid SOCKS5 routes that differ in one word are refused: the typed name, a descriptor-passing transport.
    expect(
      await isolatedRoute(said("proxycommand nc -X 5 -x 127.0.0.1:1080 %n %p"), "sam@worker"),
    ).toEqual({ unsafe: true });
    expect(
      await isolatedRoute(
        said("proxycommand nc -X 5 -x 127.0.0.1:1080 %h %p\nproxyusefdpass yes"),
        "sam@worker",
      ),
    ).toEqual({ unsafe: true });
    // The settings file is not read, so what the server needs of it is carried: the configured user, port, algorithm lists and source binding.
    const configured = await isolatedRoute(
      said(
        "proxycommand nc -X 5 -x 127.0.0.1:1080 %h %p\nciphers aes256-ctr,aes128-ctr\nmacs hmac-sha2-256\nkexalgorithms curve25519-sha256\nbindaddress 192.0.2.5",
        0,
        "hostname worker.example.test\nport 2200\nuser kun",
      ),
      "worker",
    );
    if ("unsafe" in configured) throw new Error("Refused.");
    expect(configured.destination).toBe("kun@worker.example.test");
    expect(configured.user).toBe("kun");
    expect(configured.options).toEqual(
      expect.arrayContaining([
        "Port=2200",
        "Ciphers=aes256-ctr,aes128-ctr",
        "MACs=hmac-sha2-256",
        "KexAlgorithms=curve25519-sha256",
        "BindAddress=192.0.2.5",
      ]),
    );
    const directBound = await isolatedRoute(said("bindinterface eth9"), "worker");
    if ("unsafe" in directBound) throw new Error("Refused.");
    expect(directBound.options).toEqual(
      expect.arrayContaining(["BindInterface=eth9", "ProxyCommand=none"]),
    );
    const direct = await isolatedRoute(said("proxyjump none\nproxycommand none"), "sam@worker");
    expect(direct).toEqual({
      destination: "sam@worker.example.test",
      user: "sam",
      options: ["-o", "Port=22", "-o", "ProxyCommand=none", "-o", "ProxyJump=none"],
    });
    // A run with no settings file has no name as typed to put in a proxy command's `%n`.
    expect(await isolatedRoute(said("proxycommand nc %n %p"), "sam@worker")).toEqual({
      unsafe: true,
    });
  });

  it.skipIf(process.platform === "win32")(
    "finds the system's bash and env in the folders only root writes, on a layout with /usr/bin alone as on one with /bin beside it",
    () => {
      // A folder of the account's own, with a bash and an env in it, is never a place to find them.
      const mine = scratchDir("infinitary-system-tools-");
      for (const name of ["bash", "env"])
        writeFileSync(join(mine, name), "#!/bin/sh\n", { mode: 0o755 });
      expect(systemTools([mine])).toBeNull();
      expect(systemTools(["/nowhere-at-all", mine])).toBeNull();
      const usrOnly = systemTools(["/nowhere-at-all", "/usr/bin"]);
      expect(usrOnly?.path).toBe("/usr/bin");
      expect(usrOnly?.bash).toBe("/usr/bin/bash");
      expect(usrOnly?.env).toBe("/usr/bin/env");
      // Folders in the order given, the account's own left out.
      expect(systemTools([mine, "/usr/bin"])?.path).toBe("/usr/bin");
    },
  );

  it("writes the password only to a request SSH makes after its own log said the remembered key matched, whatever a program it started says on stderr", async () => {
    const folder = scratchDir("infinitary-asked-");
    const alias = "fm0123456789abcdef";
    const invented = "invented-pw-9d2e";
    // SSH's own note, appended to the log file named by its `-E` argument, as SSH writes it.
    const pin = `echo "debug1: Host '${alias}' is known and matches the ED25519 host key." >> "$2"`;
    const signed = `echo 'Authenticated to mini.local ([192.0.2.7]:22) using "password".' >> "$2"`;
    // The same notes as a program the settings start prints them: on the stderr everything shares.
    const forgedPin = `echo "debug1: Host '${alias}' is known and matches the ED25519 host key." >&2`;
    const forgedSigned = `echo 'Authenticated to jump.test ([192.0.2.9]:22) using "publickey".' >&2`;
    // A command of the settings that asks with SSH's askpass in its environment and nothing on its input.
    const hook = `"$SSH_ASKPASS" 'hook' </dev/null >/dev/null 2>&1`;
    // Whatever is written to SSH's input in the next second. A background command of a script
    // reads nothing from it without job control, so the reader takes the pipe from a descriptor.
    const reader = (heard: string) =>
      `: > ${heard}; exec 3<&0; cat <&3 >> ${heard} & P=$!; sleep 1; kill $P`;
    // A request made after the match whose answer nothing reads: the password then waits in SSH's input.
    const post = `"$SSH_ASKPASS" 'post' </dev/null >/dev/null`;
    const ours = (heard: string) => `"$SSH_ASKPASS" 'the password: ' > ${heard}`;
    const run = async (name: string, body: (heard: string) => string[]) => {
      const path = join(folder, name);
      const heard = join(folder, `${name}.heard`);
      writeFileSync(
        path,
        [
          "#!/bin/sh",
          'case " $* " in *" -G "*) printf \'hostname mini.local\\nport 22\\nuser sam\\n\'; exit 0;; esac',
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
    // A request before the log says the key matched releases nothing, and nothing is read from SSH's input.
    const early = await run("early", (heard) => [hook, pin, reader(heard)]);
    expect(early.started).toBe(true);
    expect(early.heard).toBe("");
    expect(early.password.every((byte) => byte === 0)).toBe(true);
    // The match said on stderr, as a proxy or a command of the settings could, is no match.
    const forged = await run("forged", (heard) => [forgedPin, ours(heard)]);
    expect(forged.heard).toBe("");
    expect(forged.outcome).toBe("off");
    // The reader does see the input: a request after the match leaves the password for it.
    const control = await run("control", (heard) => [hook, pin, post, reader(heard)]);
    expect(control.heard).toBe(`${invented}\n`);
    // SSH's own request after the match is answered, once, though a program of the settings said it signed in.
    const matched = await run("matched", (heard) => [hook, forgedSigned, pin, ours(heard)]);
    expect(matched.heard).toBe(`${invented}\n`);
    expect(matched.outcome).toBe("wrong");
    // SSH's own note that it signed in ends the run's input before any request.
    const signedIn = await run("signed", (heard) => [pin, signed, "sleep 0.2", ours(heard)]);
    expect(signedIn.heard).toBe("");
  });
});
