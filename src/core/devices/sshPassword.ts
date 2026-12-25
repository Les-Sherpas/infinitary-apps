import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants, lstatSync, readlinkSync } from "node:fs";
import { chmod, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { RemoteLoginReach, RemoteLoginRefusal } from "@shared/remoteLogin";
import { cutTextEnd } from "@shared/textCut";
import { hostPlatform } from "../platform";
import { FAR_SYSTEMS } from "./farSystems";
import { resolveDestination } from "./hostKey";
import { shellWord } from "./joinCommand";
import { SSH_FAILED, SSH_OPTIONS, type SshProgram, sshArguments, sshEnv } from "./ssh";
import { sshRefusal } from "./sshRefusal";

/**
 * Letting Firstmate's own key in on a Mac that did not let the captain's in,
 * with that user's password, typed once (docs/devices.md, "The password,
 * once"). The password goes only to the Mac whose check line the captain
 * confirmed: the run checks the remembered key alone, and SSH checks it
 * before it signs in, so a Mac that answers unlike it never sees the
 * password. The password is never in an argument, the environment or a file:
 * SSH asks for it through a small program of Firstmate's (`SSH_ASKPASS`),
 * which answers nothing until SSH's own log says the remembered key matched,
 * then says so on stderr with a word only this run knows, reads the password
 * from SSH's input, which it shares, and hands it straight to SSH. SSH's own
 * log goes to a file of this run's (`-E`), so what a program the settings
 * start prints on stderr (a `Match exec` command, a proxy) can neither say the key matched nor that SSH signed in. The run
 * reads no settings file of its own (`isolatedRoute` takes the destination and
 * route from them beforehand), so no command in them runs beside the password.
 * Firstmate writes the password there once, only when that program asks,
 * only after the log said the remembered key matched, and only before SSH
 * has signed in, then ends that input. The remote command is a fixed script that
 * adds the public half to that user's `authorized_keys`. A route the
 * person's settings give that address is kept only as a plain SOCKS5 client
 * (`socks5Address`) and reached by `socks5Client`; every other
 * proxy command and every jump host would run a program of the person's account
 * beside the password, so it is refused by name before the password is asked for.
 */

/** An address the settings give no route to: SSH goes straight there. */
const DIRECT_ROUTE: readonly string[] = ["-o", "ProxyCommand=none", "-o", "ProxyJump=none"];

/** How a Mac lets a user sign in with a password, as SSH names it. */
export type PasswordMethod = "password" | "keyboard-interactive";

/**
 * The password methods that Mac offered after it refused the key, read from
 * SSH's own `-v` note; `[]` when it offers none, null when SSH said nothing.
 */
export function passwordMethods(stderr: string): PasswordMethod[] | null {
  const said = [...stderr.matchAll(/Authentications that can continue: (\S+)/g)].at(-1)?.[1];
  if (said === undefined) return null;
  const offered = said.split(",");
  return (["password", "keyboard-interactive"] as const).filter((method) =>
    offered.includes(method),
  );
}

/**
 * The options of the one run that types the password: `SSH_OPTIONS` asking
 * nothing but the password, once, with one method, its own connection (no
 * shared one) and no key or agent offered. `route` is the person's own
 * route to that address, as `isolatedRoute` rebuilt it; with none, it
 * reaches the address directly and no proxy setting applies.
 */
export function passwordSshOptions(
  methods: readonly PasswordMethod[] | null,
  route: readonly string[] = DIRECT_ROUTE,
): string[] {
  const preferred = methods?.includes("password")
    ? "password"
    : methods?.length
      ? methods[0]
      : "password,keyboard-interactive";
  return [
    ...SSH_OPTIONS.map((option) => (option === "BatchMode=yes" ? "BatchMode=no" : option)),
    "-o",
    "ControlPath=none",
    // Later than the settings file the program names, so none is read.
    "-F",
    "/dev/null",
    ...route,
    "-o",
    "PubkeyAuthentication=no",
    "-o",
    "GSSAPIAuthentication=no",
    "-o",
    "HostbasedAuthentication=no",
    "-o",
    "IdentityAgent=none",
    "-o",
    `PreferredAuthentications=${preferred}`,
    "-o",
    "PasswordAuthentication=yes",
    "-o",
    "KbdInteractiveAuthentication=yes",
    "-o",
    "NumberOfPasswordPrompts=1",
  ];
}

/**
 * Adds `$1`, Firstmate's public key line, to that user's `authorized_keys`
 * once, making the folder and the file only that user may change. A system
 * Firstmate is set up on over SSH only (`FAR_SYSTEMS`): anything else is said
 * and nothing is written.
 */
export const PLACE = [
  `case "$(uname -s 2>/dev/null)" in ${FAR_SYSTEMS.map((far) => far.uname).join("|")}) ;; *) printf 'infinitary:other-system\\n'; exit 0 ;; esac`,
  "umask 077",
  'S="$HOME/.ssh"',
  'F="$S/authorized_keys"',
  'mkdir -p "$S" || exit 3',
  'chmod go-w "$S" 2>/dev/null',
  'touch "$F" || exit 3',
  'chmod go-w "$F" 2>/dev/null',
  'if ! grep -qxF -- "$1" "$F"; then',
  '  if [ -s "$F" ] && [ -n "$(tail -c 1 "$F")" ]; then printf \'\\n\' >> "$F" || exit 3; fi',
  '  printf \'%s\\n\' "$1" >> "$F" || exit 3',
  "fi",
  "printf 'infinitary:placed\\n'",
].join("\n");

/** SSH's own note that it signed in; nothing is typed after it. */
const SIGNED_IN = /^Authenticated to /;

const PLACE_TIMEOUT_MS = 90_000;

export type PlaceKeyOutcome =
  | "placed"
  /** That Mac did not take the password. */
  | "wrong"
  /** That Mac never asked for one: it lets no one in with a password. */
  | "off"
  /** A system Firstmate is not set up on over SSH. */
  | "other-system"
  | { refusal: RemoteLoginRefusal; reach?: RemoteLoginReach };

export type PlaceKeyOptions = {
  ssh: SshProgram;
  address: string;
  /** The remembered check (`hostTrustSshOptions`): a password goes only to that Mac. */
  trusted: readonly string[];
  methods: readonly PasswordMethod[] | null;
  /** Firstmate's public key line. */
  publicLine: string;
  /** Zeroed once written, or once the run ends without asking. */
  password: Buffer;
  timeoutMs?: number;
};

/**
 * Where the run looks for the system's own tools: on a Mac and on the Linux layouts that keep
 * them apart (`/usr/bin` beside `/bin`, a Nix profile). Never the account's search path, which a
 * program of the same account can put its own `dd` on.
 */
const SYSTEM_FOLDERS = ["/usr/bin", "/bin", "/usr/local/bin", "/run/current-system/sw/bin"];

/** What one path is, as far as who may change it. */
type Owned = { uid: number; mode: number; link: boolean; dir: boolean };
export type ToolFs = { stat: (path: string) => Owned; readlink: (path: string) => string };
const realFs: ToolFs = {
  stat: (path) => {
    const at = lstatSync(path);
    return { uid: at.uid, mode: at.mode, link: at.isSymbolicLink(), dir: at.isDirectory() };
  },
  readlink: (path) => readlinkSync(path),
};

/**
 * Whether only root can change what launching `path` runs: every entry on the way, in order,
 * root-owned and not writable by others, and each link followed one step at a time with the
 * same test on where it points. Resolving the whole path at once would skip an intermediate
 * link, and the launch uses the path as written. A folder others may write is no wall unless
 * it is sticky (an entry there that root owns cannot be replaced, as in the Nix store).
 */
export function systemOwned(path: string, fs: ToolFs = realFs): boolean {
  const open = (at: Owned) => !at.link && (at.mode & 0o022) !== 0 && !(at.dir && at.mode & 0o1000);
  const LINK_LIMIT = 40;
  try {
    let rest = path.split("/").filter(Boolean);
    let at = "/";
    if (path[0] !== "/") return false;
    const root = fs.stat("/");
    if (root.uid !== 0 || open(root)) return false;
    for (let followed = 0; rest.length > 0; ) {
      const [name, ...after] = rest;
      // `at` is always a resolved folder, so stepping up is exact, unlike a lexical join.
      if (name === "." || name === "..") {
        rest = after;
        if (name === "..") at = dirname(at);
        continue;
      }
      const next = join(at, name as string);
      const entry = fs.stat(next);
      if (entry.uid !== 0 || open(entry)) return false;
      if (entry.link) {
        if (++followed > LINK_LIMIT) return false;
        const target = fs.readlink(next);
        rest = [...target.split("/").filter(Boolean), ...after];
        if (target.startsWith("/")) at = "/";
      } else {
        rest = after;
        at = next;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** The system's own tools the SOCKS5 relay runs, each by the absolute path it was found at. */
export type SystemTools = {
  bash: string;
  env: string;
  dd: string;
  od: string;
  tr: string;
  cat: string;
};

/**
 * The relay's tools, each the first executable of its name in `folders` that only root can
 * change (`systemOwned`), or null when any is missing: a route that needs them is refused
 * before a password is asked, never run with the account's. A link keeps its own name, since a
 * multi-call binary behaves by it.
 */
export function systemTools(
  folders: readonly string[] = SYSTEM_FOLDERS,
  trusted: (path: string) => boolean = systemOwned,
): SystemTools | null {
  const find = (name: string): string | undefined =>
    folders
      .map((folder) => join(folder, name))
      .find((candidate) => {
        try {
          accessSync(candidate, constants.X_OK);
        } catch {
          return false;
        }
        return trusted(candidate);
      });
  const found = {
    bash: find("bash"),
    env: find("env"),
    dd: find("dd"),
    od: find("od"),
    tr: find("tr"),
    cat: find("cat"),
  };
  const { bash, env, dd, od, tr, cat } = found;
  return bash && env && dd && od && tr && cat ? { bash, env, dd, od, tr, cat } : null;
}

/** A search path that holds nothing: the relay starts no tool by name. */
const NO_SEARCH_PATH = "/nonexistent";

/** A name or an address (IPv6 without brackets) a SOCKS5 client may be handed as data, never as shell words. */
function safeHost(host: string): boolean {
  if (isIP(host) === 6) return true;
  // A fully qualified name may end in a dot.
  return host.length <= 254 && /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?\.?$/.test(host);
}

/** A proxy host (a name, an address or a bracketed IPv6 address) and a port. */
const PROXY_ADDRESS = /^(?:\[([0-9A-Fa-f:.]+)\]|([A-Za-z0-9][A-Za-z0-9._-]*)):(\d{1,5})$/;
const PROXY_PROGRAM = /^(?:\/[A-Za-z0-9._+/-]+\/)?(nc|ncat|netcat|connect)$/;
/**
 * The SOCKS5 client the password run starts, whatever program the settings name:
 * this script, written to the run's own folder with the proxy and the destination as
 * its own data (validated, quoted), so no word of the route reaches a shell command line.
 * It asks the proxy to connect to the destination by name (so the proxy resolves it) and then
 * only copies bytes. It starts only the system's `dd`, `od`, `tr` and `cat`, each by the
 * absolute path `systemTools` verified, never by name.
 */
function socks5Client(tools: SystemTools, proxy: Socks5Endpoint, target: Socks5Endpoint): string {
  const [dd, od, tr, cat] = [tools.dd, tools.od, tools.tr, tools.cat].map(shellWord);
  // i18n-exempt: a shell script run by the system's bash, never shown to a person.
  return [
    `#!${tools.bash}`,
    `PATH=${NO_SEARCH_PATH}`,
    `proxy=${shellWord(proxy.host)}; proxyport=${proxy.port}`,
    `host=${shellWord(target.host)}; port=${target.port}`,
    'exec 3<>"/dev/tcp/$proxy/$proxyport" || exit 1',
    "exec 4<&0",
    `hex() { ${dd} bs=1 count="$1" <&3 2>/dev/null | ${od} -An -v -tx1 | ${tr} -d ' \\n'; }`,
    "printf '\\x05\\x01\\x00' >&3",
    '[ "$(hex 2)" = 0500 ] || exit 1',
    'printf "\\x05\\x01\\x00\\x03\\x$(printf %02x "${#host}")%s\\x$(printf %02x $((port >> 8)))\\x$(printf %02x $((port & 255)))" "$host" >&3',
    "head=$(hex 4)",
    'case "$head" in 05000001) hex 6 >/dev/null;; 05000004) hex 18 >/dev/null;; 05000003) n=$(hex 1); hex $((0x$n + 2)) >/dev/null;; *) exit 1;; esac',
    `${cat} <&4 >&3 &`,
    `${cat} <&3`,
    "kill $! 2>/dev/null",
    "",
  ].join("\n");
}

/** The address of the SOCKS5 proxy a proxy command describes: a host (an IPv6 address without brackets) and a port. */
export type Socks5Endpoint = { host: string; port: number };

/**
 * The proxy a proxy command describes, or null when it describes anything else:
 * `nc -X 5 -x host:port %h %p`, `ncat --proxy host:port --proxy-type socks5 %h %p` or
 * `connect -S host:port %h %p`, the host a name, an address or a bracketed IPv6 address.
 * The settings are only a description of the route here: the program they name is
 * never run by the password run, which starts `socks5Client` for that address, so
 * no program of the person's account runs beside the password.
 */
export function socks5Address(command: string): Socks5Endpoint | null {
  const words = command.trim().split(/ +/);
  const program = PROXY_PROGRAM.exec(words[0] ?? "")?.[1];
  if (!program || words.slice(-2).join(" ") !== "%h %p") return null;
  const rest = words.slice(1, -2);
  const shapes: readonly (readonly string[])[] =
    program === "connect"
      ? [["-S", "*"]]
      : program === "ncat"
        ? [
            ["--proxy", "*", "--proxy-type", "socks5"],
            ["--proxy-type", "socks5", "--proxy", "*"],
          ]
        : [
            ["-X", "5", "-x", "*"],
            ["-x", "*", "-X", "5"],
          ];
  for (const shape of shapes) {
    if (rest.length !== shape.length) continue;
    const at = shape.indexOf("*");
    if (!shape.every((word, i) => i === at || word === rest[i])) continue;
    const found = PROXY_ADDRESS.exec(rest[at] ?? "");
    const port = Number(found?.[3]);
    const host = found?.[1] ?? found?.[2];
    // A bracket holds an IPv6 address, and a bare host holds none: its colon would be the port's.
    const valid = found?.[1] ? isIP(found[1]) === 6 : host !== undefined;
    if (host && valid && port >= 1 && port <= 65535) return { host, port };
  }
  return null;
}

/**
 * The route the password run takes to `address`, as the person's own SSH
 * settings give it (`resolveDestination`, the reader the key read uses): none,
 * or the SOCKS5 proxy the settings describe (`socks5Address`), reached by `socks5Client` as the `ProxyCommand` of the run's own in a bounded environment (`socks5ProxyCommand`), no
 * shell words of the person's or of the route and its stderr thrown away. `unsafe` for every other
 * route, which Infinitary cannot keep apart from the password: a jump host or
 * any other proxy command runs a program of the person's account beside it, a
 * settings file that cannot be read never means a direct connection, a Windows
 * PC has no `env -u`, and a name as typed (`%n`) is not known to a run with no settings.
 */
export async function isolatedRoute(
  ssh: SshProgram,
  address: string,
  findTools: () => SystemTools | null = systemTools,
): Promise<
  | {
      options: readonly string[];
      destination: string;
      user: string;
      socks?: { proxy: Socks5Endpoint; target: Socks5Endpoint; tools: SystemTools };
    }
  | { unsafe: true }
> {
  const where = await resolveDestination(ssh, address);
  if (!where || where.user === undefined || !/^[^\s@:/-][^\s@:/]*$/.test(where.user))
    return { unsafe: true };
  // The run reads no settings file (`-F /dev/null`), so a command in one (`Match exec`) never
  // runs beside the password: what it needs of them is carried here, as options.
  const destination = `${where.user}@${where.host}`;
  const placed = [
    "-o",
    `Port=${where.port}`,
    ...(where.transport ?? []).flatMap((option) => ["-o", option]),
  ];
  if (where.proxyCommand === undefined && where.proxyJump === undefined)
    return { options: [...placed, ...DIRECT_ROUTE], destination, user: where.user };
  if (hostPlatform() === "win32" || where.proxyJump !== undefined) return { unsafe: true };
  // A descriptor-passing proxy is a different transport from the stream the SOCKS5 client gives.
  if (where.fdpass) return { unsafe: true };
  const proxy = socks5Address(where.proxyCommand ?? "");
  // The relay's tools are a prerequisite of the route, so a computer without them is refused before a password is asked.
  const tools = findTools();
  if (proxy === null || !safeHost(where.host) || !tools) return { unsafe: true };
  return {
    options: [...placed, "-o", "ProxyJump=none"],
    destination,
    user: where.user,
    socks: { proxy, target: { host: where.host, port: where.port }, tools },
  };
}

/** The `ProxyCommand` of the run's own: the script at `client` in a bounded environment with no askpass in reach, and no word of the route. */
function socks5ProxyCommand(tools: SystemTools, client: string): string {
  // i18n-exempt: an ssh option handed to the client, never shown to a person.
  return `ProxyCommand=${shellWord(tools.env)} -i PATH=${NO_SEARCH_PATH} ${shellWord(tools.bash)} ${shellWord(client)} 2>/dev/null`;
}

/** Places Firstmate's own key there with the password, typed at most once. */
export async function placeOwnKey(options: PlaceKeyOptions): Promise<PlaceKeyOutcome> {
  const { password } = options;
  const signal = options.ssh.remoteAccessSignal?.();
  if (signal?.aborted) {
    password.fill(0);
    signal.throwIfAborted();
  }
  if (options.trusted.length === 0) {
    password.fill(0);
    return { refusal: "host-unknown" };
  }
  const alias = options.trusted
    .find((option) => option.startsWith("HostKeyAlias="))
    ?.slice("HostKeyAlias=".length);
  if (!alias) {
    password.fill(0);
    return { refusal: "host-unknown" };
  }
  const route = await isolatedRoute(options.ssh, options.address);
  if ("unsafe" in route) {
    password.fill(0);
    return { refusal: "unreachable", reach: { step: "route" } };
  }
  // The alias is a hash under a fixed prefix; anything else is no alias of this app's.
  if (!/^[A-Za-z0-9._-]+$/.test(alias)) {
    password.fill(0);
    return { refusal: "host-unknown" };
  }
  const nonce = randomBytes(16).toString("hex");
  const folder = await mkdtemp(join(tmpdir(), "infinitary-p-"));
  try {
    await chmod(folder, 0o700);
    const askpass = join(folder, "askpass");
    const log = join(folder, "ssh.log");
    const client = join(folder, "socks5");
    if (route.socks)
      await writeFile(
        client,
        socks5Client(route.socks.tools, route.socks.proxy, route.socks.target),
        { mode: 0o700 },
      );
    // SSH's own note that the key under that alias matched, as it writes it to its log.
    // i18n-exempt: SSH's own debug note, read and never shown
    const pinnedLine = `^debug1: Host '${alias}' is known and matches the [^ ]* host key\\.`;
    // The shell's own read and printf: the password is never a process's argument.
    // Anything that runs this before the log says the key matched (a hook of the settings, the
    // shell that starts a proxy) is answered with nothing and reads nothing.
    // i18n-exempt: the text of a shell script
    await writeFile(
      askpass,
      [
        "#!/bin/sh",
        // The shell's own `read` and `case`, no tool by name: nothing of the account's search path is ever asked.
        `[ -r ${shellWord(log)} ] || exit 1`,
        "found=",
        // SSH's own log ends its lines with a carriage return in some builds.
        "cr=$(printf '\\r')",
        "while read -r line; do",
        '  line=${line%"$cr"}',
        `  rest=\${line#"debug1: Host '${alias}' is known and matches the "}`,
        '  [ "$rest" != "$line" ] || continue',
        "  word=${rest%% *}",
        '  [ -n "$word" ] && [ "${rest#"$word"}" = " host key." ] && found=1 && break',
        `done < ${shellWord(log)}`,
        '[ -n "$found" ] || exit 1',
        `printf 'infinitary:askpass=%s\\n' '${nonce}' >&2`,
        "IFS= read -r P || exit 1",
        "printf '%s\\n' \"$P\"",
        "",
      ].join("\n"),
      { mode: 0o700 },
    );
    await chmod(askpass, 0o700);
    const args = sshArguments(
      options.ssh,
      route.destination,
      ["/bin/sh", "-c", PLACE, "firstmate", options.publicLine],
      [
        ...passwordSshOptions(options.methods, [
          ...route.options,
          ...(route.socks ? ["-o", socks5ProxyCommand(route.socks.tools, client)] : []),
        ]),
        ...options.trusted,
      ],
    );
    // `-E`: SSH's own notes go to this file, apart from the stderr every program it starts shares.
    args.unshift("-E", log);
    const pinnedNote = new RegExp(`${pinnedLine}$`);
    // SSH starts a proxy command with $SHELL: a plain `sh` reads no startup file, so nothing of the
    // person's reaches the askpass before the helper's own scrub.
    const env: NodeJS.ProcessEnv = {
      ...sshEnv(),
      SSH_ASKPASS: askpass,
      SSH_ASKPASS_REQUIRE: "force",
      SHELL: "/bin/sh",
    };
    delete env.BASH_ENV;
    delete env.ENV;
    const ran = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
      typed: boolean;
    }>((resolve) => {
      const child = spawn(options.ssh.program, args, {
        env,
        stdio: ["pipe", "pipe", "pipe"],
        // Its own process group: this attempt owns every process SSH started, the relay of a SOCKS5 route included.
        detached: hostPlatform() !== "win32",
        ...(signal ? { signal, killSignal: "SIGKILL" } : {}),
      });
      const endGroup = () => {
        if (hostPlatform() === "win32" || child.pid === undefined) return;
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // Nothing of the group is left.
        }
      };
      signal?.addEventListener("abort", endGroup, { once: true });
      let stdout = "";
      let stderr = "";
      let notes = "";
      let held = "";
      let heldNotes = "";
      let readAt = 0;
      let typed = false;
      let signedIn = false;
      let pinned = false;
      const input = child.stdin;
      input?.on("error", () => {});
      // The password goes only to a request this SSH makes after its own log said the remembered key matched.
      const type = () => {
        if (settled || typed || signedIn || !pinned || !input) return;
        typed = true;
        const once = Buffer.concat([password, Buffer.from("\n")]);
        password.fill(0);
        input.end(once, () => once.fill(0));
      };
      const letGo = () => {
        password.fill(0);
        if (input && !input.writableEnded) input.end();
      };
      // What SSH itself logged: only that process writes the file, so only it can say the key matched or that it signed in.
      // One read at a time, each from where the last stopped: a read asked for while another runs waits for it,
      // so the lines SSH wrote before a request are all seen before the password is typed on it.
      let reading: Promise<void> = Promise.resolve();
      let queued = 0;
      const readLog = (): Promise<void> => {
        queued += 1;
        reading = reading.then(readMore).finally(() => {
          queued -= 1;
        });
        return reading;
      };
      const readMore = async () => {
        let fresh = "";
        try {
          const file = await open(log, "r");
          try {
            const chunk = Buffer.alloc(KEEP_BYTES);
            const { bytesRead } = await file.read(chunk, 0, chunk.length, readAt);
            readAt += bytesRead;
            fresh = chunk.subarray(0, bytesRead).toString("utf8");
          } finally {
            await file.close();
          }
        } catch {
          return;
        }
        notes = keepEnd(notes + fresh);
        heldNotes += fresh;
        for (let at = heldNotes.indexOf("\n"); at >= 0; at = heldNotes.indexOf("\n")) {
          const line = heldNotes.slice(0, at).trim();
          heldNotes = heldNotes.slice(at + 1);
          if (SIGNED_IN.test(line)) {
            signedIn = true;
            if (!typed) letGo();
          } else if (pinnedNote.test(line)) {
            pinned = true;
          }
        }
        if (heldNotes.length > KEEP_BYTES) heldNotes = "";
      };
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout = keepEnd(stdout + chunk.toString("utf8"));
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        stderr = keepEnd(stderr + text);
        held += text;
        for (let at = held.indexOf("\n"); at >= 0; at = held.indexOf("\n")) {
          const line = held.slice(0, at).trim();
          held = held.slice(at + 1);
          if (line === `infinitary:askpass=${nonce}`) {
            // The request is the askpass's own, which answers only once the log says the key matched.
            void readLog().then(type);
          }
        }
        if (held.length > KEEP_BYTES) held = "";
      });
      const watch = setInterval(() => {
        // A tick that finds a read still queued adds none: a stale read must not wait ahead of the release and the last read.
        if (queued === 0) void readLog();
      }, LOG_POLL_MS);
      // The whole group is ended, not only SSH: a descendant that holds SSH's streams would keep them open and this run waiting.
      const stop = () => {
        endGroup();
        child.kill("SIGKILL");
      };
      const timer = setTimeout(stop, options.timeoutMs ?? PLACE_TIMEOUT_MS);
      timer.unref?.();
      let grace: NodeJS.Timeout | undefined;
      let settled = false;
      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(grace);
        clearInterval(watch);
        signal?.removeEventListener("abort", endGroup);
        // A relay that SSH's stop left waiting on its proxy holds the socket until this ends it.
        endGroup();
        // The last of SSH's notes are read before the run answers; the password is already out of reach of a late request.
        letGo();
        void readLog().then(() => resolve({ code, stdout, stderr: `${notes}\n${stderr}`, typed }));
      };
      child.once("error", (error) => {
        stderr += `\n${error.message}`;
        finish(SSH_FAILED);
      });
      child.once("exit", (code) => {
        // SSH is gone: whatever of its group is left is ended, so its streams close; this run does not wait on them past a short grace.
        endGroup();
        grace = setTimeout(() => finish(code), EXIT_GRACE_MS);
        grace.unref?.();
      });
      child.once("close", (code) => finish(code));
    });
    if (/^infinitary:other-system$/m.test(ran.stdout)) return "other-system";
    if (ran.code === 0 && /^infinitary:placed$/m.test(ran.stdout)) return "placed";
    if (ran.code === SSH_FAILED) {
      if (/Permission denied|Too many authentication failures/.test(ran.stderr))
        return ran.typed ? "wrong" : "off";
      return { refusal: sshRefusal(ran.stderr) };
    }
    return { refusal: "failed" };
  } finally {
    password.fill(0);
    await rm(folder, { recursive: true, force: true });
  }
}

const KEEP_BYTES = 64 * 1024;
const LOG_POLL_MS = 20;
const EXIT_GRACE_MS = 2_000;

function keepEnd(text: string): string {
  return cutTextEnd(text, KEEP_BYTES);
}
