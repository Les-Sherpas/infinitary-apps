import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  isolatedRoute,
  passwordMethods,
  passwordSshOptions,
  placeOwnKey,
  systemOwned,
  systemTools,
} from "./sshPassword";

// Each read of SSH's log waits `slowRead.ms` first, so one read outlasts many timer ticks of the run.
const slowRead = vi.hoisted(() => ({ ms: 0, opens: 0 }));
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      if (slowRead.ms > 0) {
        slowRead.opens += 1;
        await new Promise((resolve) => setTimeout(resolve, slowRead.ms));
      }
      return actual.open(...args);
    },
  };
});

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
    // A computer without the relay's tools refuses a SOCKS5 route, and keeps a direct one: that prerequisite is the route's, not the release gate's.
    expect(
      await isolatedRoute(
        said("proxycommand nc -X 5 -x 127.0.0.1:1080 %h %p"),
        "sam@worker",
        () => null,
      ),
    ).toEqual({ unsafe: true });
    expect(await isolatedRoute(said(""), "sam@worker", () => null)).toMatchObject({
      destination: "sam@worker.example.test",
    });
    // A fully qualified name keeps its final dot, which the proxy then resolves as the absolute name it is.
    const absolute = await isolatedRoute(
      said(
        "proxycommand nc -X 5 -x 127.0.0.1:1080 %h %p",
        0,
        "hostname worker.example.test.\nport 22\nuser sam",
      ),
      "sam@worker",
    );
    if ("unsafe" in absolute) throw new Error("Refused an absolute name.");
    expect(absolute.socks?.target).toEqual({ host: "worker.example.test.", port: 22 });
    // A destination that is no name or address is never put in a script, whatever else the route is.
    for (const host of ["a;id", "$(id)", "a b", "a'b", "-oProxyCommand=x", "a.test\\", ".", ".a"])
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
  }, 30_000);

  /** A folder holding every tool the relay runs, as the files a lookup finds. */
  function toolFolder(names: readonly string[] = ["bash", "env", "dd", "od", "tr", "cat"]) {
    const folder = scratchDir("infinitary-system-tools-");
    for (const name of names) writeFileSync(join(folder, name), "#!/bin/sh\n", { mode: 0o755 });
    return folder;
  }

  it("selects each tool of the relay from the first folder that holds a trusted one, by the path it was found at, whatever layout the system has", () => {
    const first = toolFolder(["env", "dd", "od"]);
    const second = toolFolder();
    const trusted = (path: string) => path.startsWith(first) || path.startsWith(second);
    // bash, tr and cat live in the second folder only, as on a layout that keeps them apart.
    expect(systemTools([first, second], trusted)).toEqual({
      bash: join(second, "bash"),
      env: join(first, "env"),
      dd: join(first, "dd"),
      od: join(first, "od"),
      tr: join(second, "tr"),
      cat: join(second, "cat"),
    });
    // No folder trusted, or a tool nowhere: no relay, never a lookup of the account's.
    expect(systemTools([first, second], () => false)).toBeNull();
    expect(systemTools([first], trusted)).toBeNull();
    // A folder that looks acceptable does not make an untrusted executable in it acceptable.
    const only = toolFolder();
    expect(systemTools([only], (path) => !path.endsWith("/dd"))).toBeNull();
    expect(
      systemTools([only, second], (path) => !path.startsWith(only) || !path.endsWith("/dd"))?.dd,
    ).toBe(join(second, "dd"));
  });

  it("trusts a tool only when root owns it and every folder above it, and its link target and the folders above that", () => {
    const entry = (
      uid: number,
      mode: number,
      extra: Partial<{ link: boolean; dir: boolean }> = {},
    ) => ({
      uid,
      mode,
      link: false,
      dir: false,
      ...extra,
    });
    const folder = (uid = 0, mode = 0o755) => entry(uid, mode, { dir: true });
    const fsOf = (
      entries: Record<string, ReturnType<typeof entry>>,
      links: Record<string, string> = {},
    ) => ({
      stat: (path: string) => {
        const found = entries[path];
        if (!found) throw new Error(path);
        return found;
      },
      readlink: (path: string) => {
        const found = links[path];
        if (found === undefined) throw new Error(path);
        return found;
      },
    });
    const system = {
      "/": folder(),
      "/usr": folder(),
      "/usr/bin": folder(),
      "/usr/bin/dd": entry(0, 0o755),
    };
    expect(systemOwned("/usr/bin/dd", fsOf(system))).toBe(true);
    // An ancestor the account owns, though the folder holding the tool looks right.
    expect(systemOwned("/usr/bin/dd", fsOf({ ...system, "/usr": folder(1000) }))).toBe(false);
    // The tool itself, or a folder others may write.
    expect(systemOwned("/usr/bin/dd", fsOf({ ...system, "/usr/bin/dd": entry(1000, 0o755) }))).toBe(
      false,
    );
    expect(systemOwned("/usr/bin/dd", fsOf({ ...system, "/usr/bin/dd": entry(0, 0o775) }))).toBe(
      false,
    );
    expect(systemOwned("/usr/bin/dd", fsOf({ ...system, "/usr/bin": folder(0, 0o777) }))).toBe(
      false,
    );
    // A sticky folder others may write cannot have a root-owned entry replaced, as the Nix store.
    expect(systemOwned("/usr/bin/dd", fsOf({ ...system, "/usr/bin": folder(0, 0o1775) }))).toBe(
      true,
    );
    // A link root owns that resolves to the account's file, or through the account's folder.
    const linked = {
      ...system,
      "/usr/bin/dd": entry(0, 0o777, { link: true }),
      "/home": folder(1000),
      "/home/me": folder(1000),
      "/home/me/dd": entry(1000, 0o755),
      "/store": folder(),
      "/store/dd": entry(0, 0o555),
    };
    expect(systemOwned("/usr/bin/dd", fsOf(linked, { "/usr/bin/dd": "/home/me/dd" }))).toBe(false);
    expect(systemOwned("/usr/bin/dd", fsOf(linked, { "/usr/bin/dd": "/store/dd" }))).toBe(true);
    expect(
      systemOwned(
        "/usr/bin/dd",
        fsOf(
          { ...linked, "/usr/bin/dd": entry(1000, 0o777, { link: true }) },
          { "/usr/bin/dd": "/store/dd" },
        ),
      ),
    ).toBe(false);
    // An intermediate link: the tool and the folder it ends in look right, but the launch path goes
    // through a link whose target folder the account owns.
    const detour = {
      "/": folder(),
      "/usr": folder(),
      "/usr/bin": entry(0, 0o777, { link: true }),
      "/opt": folder(),
      "/opt/tools": folder(0),
      "/opt/tools/dd": entry(0, 0o755),
    };
    expect(systemOwned("/usr/bin/dd", fsOf(detour, { "/usr/bin": "/opt/tools" }))).toBe(true);
    expect(
      systemOwned(
        "/usr/bin/dd",
        fsOf({ ...detour, "/opt": folder(1000) }, { "/usr/bin": "/opt/tools" }),
      ),
    ).toBe(false);
    expect(
      systemOwned(
        "/usr/bin/dd",
        fsOf(
          { ...detour, "/usr/bin": entry(1000, 0o777, { link: true }) },
          { "/usr/bin": "/opt/tools" },
        ),
      ),
    ).toBe(false);
    // A relative link is followed from the folder holding it, and a loop is refused.
    expect(systemOwned("/usr/bin/dd", fsOf(detour, { "/usr/bin": "../opt/tools" }))).toBe(true);
    expect(systemOwned("/usr/bin/dd", fsOf(detour, { "/usr/bin": "/usr/bin" }))).toBe(false);
    // The real thing: a system tool is root's, a file of this account's own is not.
    if (process.platform !== "win32") {
      expect(systemOwned("/usr/bin/env")).toBe(true);
      expect(systemOwned(join(toolFolder(), "dd"))).toBe(false);
    }
  });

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
    const denied = "echo 'sam@mini.local: Permission denied (password).'";
    const run = async (
      name: string,
      body: (heard: string) => string[],
      destinationDenied = true,
    ) => {
      const path = join(folder, name);
      const heard = join(folder, `${name}.heard`);
      writeFileSync(
        path,
        [
          "#!/bin/sh",
          'case " $* " in *" -G "*) printf \'hostname mini.local\\nport 22\\nuser sam\\n\'; exit 0;; esac',
          ...body(heard),
          destinationDenied ? `${denied} >> "$2"` : `${denied} >&2`,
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
    // A pin or refusal on shared stderr is not the destination client's.
    const forged = await run("forged", (heard) => [forgedPin, ours(heard)], false);
    expect(forged.heard).toBe("");
    expect(forged.outcome).toEqual({ refusal: "unreachable" });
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

  // The review of the timer repair: a read of SSH's log that outlasts many 20 ms ticks must not pile reads
  // up ahead of the password's release or of the run's end.
  it("releases the password and ends the run while one read of SSH's log outlasts many timer ticks, without queuing a read per tick", async () => {
    const folder = scratchDir("infinitary-slow-read-");
    const alias = "fm0123456789abcdef";
    const invented = "invented-pw-4c1a";
    const pin = `echo "debug1: Host '${alias}' is known and matches the ED25519 host key." >> "$2"`;
    const signed = `echo 'Authenticated to mini.local ([192.0.2.7]:22) using "password".' >> "$2"`;
    const run = async (name: string, body: string[]) => {
      const path = join(folder, name);
      const heard = join(folder, `${name}.heard`);
      writeFileSync(
        path,
        [
          "#!/bin/sh",
          'case " $* " in *" -G "*) printf \'hostname mini.local\nport 22\nuser sam\n\'; exit 0;; esac',
          ...body.map((line) => line.replaceAll("HEARD", heard)),
          `echo 'sam@mini.local: Permission denied (password).' >> "$2"`,
          "exit 255",
          "",
        ].join("\n"),
      );
      chmodSync(path, 0o755);
      slowRead.ms = 250;
      slowRead.opens = 0;
      const password = Buffer.from(invented);
      const began = Date.now();
      try {
        const outcome = await placeOwnKey({
          ssh: { program: path, args: [] },
          address: "sam@mini.local",
          trusted: ["-o", `HostKeyAlias=${alias}`],
          methods: ["password"],
          publicLine: "ssh-ed25519 AAAA infinitary",
          password,
          timeoutMs: 8_000,
        });
        return {
          outcome,
          password,
          opens: slowRead.opens,
          took: Date.now() - began,
          heard: existsSync(heard) ? readFileSync(heard, "utf8") : "",
        };
      } finally {
        slowRead.ms = 0;
      }
    };
    // SSH keeps running 1.5 s after its request, in a run whose read takes 250 ms: a tick comes every 20 ms.
    const released = await run("released", [
      pin,
      "sleep 0.05",
      `"$SSH_ASKPASS" 'the password: ' > HEARD`,
      "sleep 1.5",
    ]);
    expect(released.heard).toBe(`${invented}\n`);
    expect(released.outcome).toBe("wrong");
    // One read per 250 ms, the first of them started by the first tick, and the last one at the end.
    expect(released.opens).toBeLessThanOrEqual(10);
    expect(released.took).toBeLessThan(5_000);
    // The note that SSH signed in, still being read when SSH asks, ends the input before the request is answered.
    const stopped = await run("stopped", [
      pin,
      signed,
      "sleep 0.05",
      `"$SSH_ASKPASS" 'the password: ' > HEARD`,
      "sleep 1.5",
    ]);
    expect(stopped.heard).toBe("");
    expect(stopped.password.every((byte) => byte === 0)).toBe(true);
    expect(stopped.opens).toBeLessThanOrEqual(10);
    expect(stopped.took).toBeLessThan(5_000);
    // Without the guard a read is queued on every tick, so the run ends only after all of them, more than a hundred in this run: the
    // time here lets it end and remove its folder, so a failing check says what broke and leaves nothing behind.
  }, 90_000);
});
