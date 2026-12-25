import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteLoginReach, RemoteLoginRefusal } from "@shared/remoteLogin";
import { cutTextEnd } from "@shared/textCut";
import { hostEnv } from "../hostEnv";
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
 * start prints on stderr (a proxy, a jump host's SSH, a `Match exec`
 * command) can neither say the key matched nor that SSH signed in. The run
 * reads no settings file of its own (`isolatedRoute` takes the destination and
 * route from them beforehand), so no command in them runs beside the password.
 * Firstmate writes the password there once, only when that program asks,
 * only after the log said the remembered key matched, and only before SSH
 * has signed in, then ends that input. The remote command is a fixed script that
 * adds the public half to that user's `authorized_keys`. A route the
 * person's settings give that address (a proxy command or jump hosts) is
 * kept, as an isolated copy (`isolatedRoute`): the password never goes
 * further than the one SSH that checks the key, and a route that cannot be
 * isolated that way is refused by name before the password is asked for.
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

/** What a helper on the route never inherits: nothing there may ask for, or be handed, the password. */
const ROUTE_UNSET = ["-u", "SSH_ASKPASS", "-u", "SSH_ASKPASS_REQUIRE", "-u", "DISPLAY"];

/**
 * What OpenSSH's own `ProxyJump` sets on the SSH it starts for the last hop.
 * Its `ProxyUseFdpass` stays the hop's own, so a proxy configured for that hop keeps its transport.
 */
const JUMP_HELPER_OPTIONS = [
  "-o",
  "BatchMode=yes",
  "-o",
  "ForwardAgent=no",
  "-o",
  "PermitLocalCommand=no",
  "-o",
  "ClearAllForwardings=yes",
  "-o",
  "RemoteCommand=none",
  "-o",
  "RequestTTY=no",
];

/** `[user@]host[:port]`, as `ProxyJump` writes a hop, or an `ssh://` form, as SSH's own destination. */
function jumpDestination(hop: string): string | null {
  if (/^ssh:\/\/[^\s/]+$/.test(hop)) return hop;
  const parts =
    /^(?:([^@\s:/]+)@)?(\[[0-9A-Fa-f:.]+\]|[^@\s:/[\]-][^@\s:/[\]]*)(?::(\d{1,5}))?$/.exec(hop);
  if (!parts) return null;
  const [, user, host, port] = parts;
  return `ssh://${user ? `${user}@` : ""}${host}${port ? `:${port}` : ""}`;
}

/**
 * The route the password run takes to `address`, as the person's own SSH
 * settings give it (`resolveDestination`, the reader the key read uses): a
 * proxy command or jump hosts are kept, as a `ProxyCommand` of the run's own
 * that starts them without `SSH_ASKPASS`, `SSH_ASKPASS_REQUIRE` or `DISPLAY`
 * and with their stderr thrown away (`placeOwnKey` also keeps SSH's own notes
 * in a file of its own, so what any program prints on stderr cannot pass for
 * them). The proxy command
 * runs in the shell SSH itself would have used. Jump hosts become one
 * `ssh -W` helper of the same kind, signed in to as the settings say and
 * never asked for a password; the last hop keeps its user and port.
 * `unsafe` when the route cannot be read or rebuilt that way: a settings
 * file that cannot be read never means a direct connection, a Windows PC has
 * no `env -u`, and a jump host that is no host would be read as an option.
 */
export async function isolatedRoute(
  ssh: SshProgram,
  address: string,
): Promise<{ options: readonly string[]; destination: string } | { unsafe: true }> {
  const where = await resolveDestination(ssh, address);
  if (!where || where.user === undefined || !/^[^\s@:/-][^\s@:/]*$/.test(where.user))
    return { unsafe: true };
  // The run reads no settings file (`-F /dev/null`), so a command in one (`Match exec`) never
  // runs beside the password: what it needs of them is the destination, port and route, here.
  const destination = `${where.user}@${where.host}`;
  // The settings file is not read, so the algorithm lists a server may need are carried from it.
  const placed = [
    "-o",
    `Port=${where.port}`,
    ...(where.transport ?? []).flatMap((option) => ["-o", option]),
  ];
  if (where.proxyCommand === undefined && where.proxyJump === undefined)
    return { options: [...placed, ...DIRECT_ROUTE], destination };
  if (hostPlatform() === "win32") return { unsafe: true };
  // `%n` is the name as typed, which a run with no settings no longer has.
  if (where.proxyCommand?.includes("%n")) return { unsafe: true };
  const helper = (words: string): string =>
    `/usr/bin/env ${ROUTE_UNSET.join(" ")} ${words} 2>/dev/null`;
  if (where.proxyCommand !== undefined) {
    const shell = hostEnv().SHELL || "/bin/sh";
    return {
      options: [
        ...placed,
        "-o",
        `ProxyCommand=${helper(`${shellWord(shell)} -c ${shellWord(where.proxyCommand)}`)}`,
        "-o",
        "ProxyJump=none",
        // A proxy command that hands the connection over as a descriptor keeps doing so.
        ...(where.fdpass ? ["-o", "ProxyUseFdpass=yes"] : []),
      ],
      destination,
    };
  }
  const hops = (where.proxyJump ?? "").split(",").map((hop) => hop.trim());
  const last = jumpDestination(hops.pop() ?? "");
  if (last === null || hops.some((hop) => jumpDestination(hop) === null)) return { unsafe: true };
  const words = [
    ssh.program,
    ...ssh.args,
    ...JUMP_HELPER_OPTIONS,
    "-W",
    "[%h]:%p",
    ...(hops.length > 0 ? ["-J", hops.join(",")] : []),
    "--",
    last,
  ]
    .map(shellWord)
    .join(" ");
  // Native ProxyJump keeps the outer SSH's transport a stream; the translated one does too. The last hop's own transport is left as configured.
  return {
    options: [
      ...placed,
      "-o",
      `ProxyCommand=${helper(words)}`,
      "-o",
      "ProxyJump=none",
      "-o",
      "ProxyUseFdpass=no",
    ],
    destination,
  };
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
  const folder = mkdtempSync(join(tmpdir(), "infinitary-p-"));
  try {
    chmodSync(folder, 0o700);
    const askpass = join(folder, "askpass");
    const log = join(folder, "ssh.log");
    // SSH's own note that the key under that alias matched, as it writes it to its log.
    // i18n-exempt: SSH's own debug note, read and never shown
    const pinnedLine = `^debug1: Host '${alias}' is known and matches the [^ ]* host key\\.`;
    // The shell's own read and printf: the password is never a process's argument.
    // Anything that runs this before the log says the key matched (a hook of the settings, the
    // shell that starts a proxy) is answered with nothing and reads nothing.
    // i18n-exempt: the text of a shell script
    writeFileSync(
      askpass,
      [
        "#!/bin/sh",
        `grep -q ${shellWord(`${pinnedLine}[[:space:]]*$`)} ${shellWord(log)} 2>/dev/null || exit 1`,
        `printf 'infinitary:askpass=%s\\n' '${nonce}' >&2`,
        "IFS= read -r P || exit 1",
        "printf '%s\\n' \"$P\"",
        "",
      ].join("\n"),
      { mode: 0o700 },
    );
    chmodSync(askpass, 0o700);
    const args = sshArguments(
      options.ssh,
      route.destination,
      ["/bin/sh", "-c", PLACE, "firstmate", options.publicLine],
      [...passwordSshOptions(options.methods, route.options), ...options.trusted],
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
        ...(signal ? { signal, killSignal: "SIGKILL" } : {}),
      });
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
        if (typed || signedIn || !pinned || !input) return;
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
      const readLog = () => {
        let fresh = "";
        try {
          const fd = openSync(log, "r");
          try {
            const chunk = Buffer.alloc(KEEP_BYTES);
            const got = readSync(fd, chunk, 0, chunk.length, readAt);
            readAt += got;
            fresh = chunk.subarray(0, got).toString("utf8");
          } finally {
            closeSync(fd);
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
            readLog();
            type();
          }
        }
        if (held.length > KEEP_BYTES) held = "";
      });
      const watch = setInterval(readLog, LOG_POLL_MS);
      const timer = setTimeout(() => child.kill("SIGTERM"), options.timeoutMs ?? PLACE_TIMEOUT_MS);
      timer.unref?.();
      let settled = false;
      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(watch);
        readLog();
        letGo();
        resolve({ code, stdout, stderr: `${notes}\n${stderr}`, typed });
      };
      child.once("error", (error) => {
        stderr += `\n${error.message}`;
        finish(SSH_FAILED);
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
    rmSync(folder, { recursive: true, force: true });
  }
}

const KEEP_BYTES = 64 * 1024;
const LOG_POLL_MS = 20;

function keepEnd(text: string): string {
  return cutTextEnd(text, KEEP_BYTES);
}
