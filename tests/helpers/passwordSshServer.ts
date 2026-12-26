import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Server, utils } from "ssh2";
import { scratchDir } from "./scratchDirs";

/**
 * A throwaway SSH server on loopback that checks one invented password, which
 * the system's own `sshd` cannot do when it runs as the test's own user (the
 * limit `tests/helpers/sshServer.ts` documents). It lets a user in with that
 * password or with a key listed in the home's `authorized_keys`, runs the
 * remote command of a session as a shell with that home, and records each
 * connection's sign-ins and commands in order, never the password itself, so
 * a test can see that the key was placed in the very session the password
 * signed in.
 */

export type PasswordSshEvent =
  | { connection: number; kind: "password"; accepted: boolean }
  | { connection: number; kind: "publickey"; accepted: boolean }
  | { connection: number; kind: "exec"; command: string };

export type PasswordSshServer = {
  port: number;
  /** The server's own host key as a line of `known_hosts` holds it: type, then the key. */
  hostKey: { type: string; publicKey: string };
  /** Every sign-in and command so far, in order. */
  events: () => PasswordSshEvent[];
  stop: () => Promise<void>;
};

/**
 * Starts the server for `user`, whose home is `home`; `password` is the only one it takes, and
 * `allowed` names the only commands a session may run (any other is refused, so a stray local client
 * is given no shell).
 */
export async function startPasswordSshServer(options: {
  user: string;
  password: string;
  home: string;
  allowed: (command: string) => boolean;
}): Promise<PasswordSshServer> {
  const dir = scratchDir("infinitary-password-sshd-");
  const keyFile = join(dir, "host");
  execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", keyFile]);
  const [type = "", publicKey = ""] = readFileSync(`${keyFile}.pub`, "utf8").split(" ");
  const events: PasswordSshEvent[] = [];
  const open = new Set<{ end: () => void }>();
  let connections = 0;

  const listed = (): ReturnType<typeof utils.parseKey>[] => {
    const file = join(options.home, ".ssh", "authorized_keys");
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => utils.parseKey(line));
  };

  const server = new Server({ hostKeys: [readFileSync(keyFile)] }, (client) => {
    // Numbered by its first event, so a connection that only read the host key has no number.
    let number = 0;
    const record = (
      event: PasswordSshEvent extends infer E
        ? E extends unknown
          ? Omit<E, "connection">
          : never
        : never,
    ) => {
      number ||= ++connections;
      events.push({ ...event, connection: number } as PasswordSshEvent);
    };
    open.add(client);
    client.on("close", () => open.delete(client));
    client.on("error", () => {});
    client.on("authentication", (ctx) => {
      if (ctx.username !== options.user) return ctx.reject(["password", "publickey"]);
      if (ctx.method === "password") {
        const accepted = ctx.password === options.password;
        record({ kind: "password", accepted });
        return accepted ? ctx.accept() : ctx.reject(["password", "publickey"]);
      }
      if (ctx.method === "publickey") {
        const known = listed().find(
          (key) => !(key instanceof Error) && key.getPublicSSH().equals(ctx.key.data),
        );
        // A client first asks whether the key would do, without a signature; only the signed one counts.
        if (!known || known instanceof Error) return ctx.reject(["password", "publickey"]);
        if (!ctx.signature) return ctx.accept();
        const signed = known.verify(ctx.blob ?? Buffer.alloc(0), ctx.signature, ctx.hashAlgo);
        record({ kind: "publickey", accepted: signed === true });
        return signed === true ? ctx.accept() : ctx.reject(["password", "publickey"]);
      }
      return ctx.reject(["password", "publickey"]);
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        const session = accept();
        session.on("exec", (acceptExec, reject, info) => {
          if (!options.allowed(info.command)) return reject();
          const stream = acceptExec();
          record({ kind: "exec", command: info.command });
          const shell = spawn("/bin/sh", ["-c", info.command], {
            env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: options.home },
            cwd: options.home,
            stdio: ["pipe", "pipe", "pipe"],
          });
          stream.pipe(shell.stdin);
          // Left open until the exit status is sent: a channel that ended cannot carry one.
          shell.stdout.pipe(stream, { end: false });
          shell.stderr.pipe(stream.stderr, { end: false });
          shell.on("close", (code) => {
            stream.exit(code ?? 255);
            stream.end();
          });
        });
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    hostKey: { type, publicKey: publicKey.trim() },
    events: () => [...events],
    stop: async () => {
      for (const client of open) client.end();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
