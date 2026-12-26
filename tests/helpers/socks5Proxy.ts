import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { shellWord } from "../../src/core/devices/joinCommand";
import { claimedPort } from "./claimedPort";
import { scratchDir } from "./scratchDirs";

/**
 * A throwaway SOCKS5 proxy on loopback for a hostname only it can resolve, as
 * a private network's proxy resolves a tailnet-only worker's name
 * (docs/devices.md, "The password, once"). It takes the destination as a
 * domain name (ATYP 3, the proxy resolves it), maps only the names it was
 * given to a loopback server, refuses every other name as unreachable, and
 * records each request by name, never any bytes, since what follows is SSH.
 *
 * `command` is the `ProxyCommand` a person's settings give such a name: a
 * `nc -X 5 -x` stand-in (a small SOCKS5 client). It writes down each run's
 * facts, never a secret, and, when its environment names an askpass program,
 * asks it first, as a client that asks for the proxy's own password does.
 */

export type Socks5Request = { host: string; port: number; reached: boolean };

export type Socks5Proxy = {
  port: number;
  /** The `ProxyCommand` that dials through this proxy, for `%h` and `%p`. */
  command: string;
  /** A proxy command that is the same client under no SOCKS5 client's name, which the password run refuses. */
  otherCommand: string;
  /** Each request the proxy answered, in order. */
  requests: () => Socks5Request[];
  /** Each run of `command`: whether its environment named an askpass, a required one, or a display. */
  helperRuns: () => { askpass: boolean; required: boolean; display: boolean; asked: boolean }[];
  stop: () => Promise<void>;
};

const CLIENT = `
const { connect } = require("node:net");
const { appendFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const [proxyPort, host, port, record] = process.argv.slice(2);
const askpass = process.env.SSH_ASKPASS;
let asked = false;
if (askpass) {
  asked = true;
  spawnSync(askpass, ["the proxy's password: "], { stdio: ["inherit", "ignore", "inherit"] });
}
appendFileSync(record, JSON.stringify({
  askpass: askpass !== undefined,
  required: process.env.SSH_ASKPASS_REQUIRE !== undefined,
  display: process.env.DISPLAY !== undefined,
  asked,
}) + "\\n");
const socket = connect(Number(proxyPort), "127.0.0.1");
let stage = 0;
let held = Buffer.alloc(0);
socket.on("connect", () => socket.write(Buffer.from([5, 1, 0])));
socket.on("data", (chunk) => {
  if (stage === 2) { process.stdout.write(chunk); return; }
  held = Buffer.concat([held, chunk]);
  if (stage === 0 && held.length >= 2) {
    held = held.subarray(2);
    stage = 1;
    const name = Buffer.from(host);
    socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([Number(port) >> 8, Number(port) & 255])]));
  }
  if (stage === 1 && held.length >= 10) {
    if (held[1] !== 0) process.exit(1);
    const rest = held.subarray(10);
    held = Buffer.alloc(0);
    stage = 2;
    if (rest.length) process.stdout.write(rest);
    process.stdin.on("data", (data) => socket.write(data));
    process.stdin.on("end", () => socket.end());
  }
});
socket.on("close", () => process.exit(0));
socket.on("error", () => process.exit(1));
`;

/** Starts the proxy: `names` maps each name it resolves to the loopback port behind it. */
export async function startSocks5Proxy(names: Record<string, number>): Promise<Socks5Proxy> {
  const dir = scratchDir("infinitary-socks5-");
  const port = await claimedPort();
  const seen: Socks5Request[] = [];
  const open = new Set<Socket>();
  const server: Server = createServer((client) => {
    open.add(client);
    client.on("close", () => open.delete(client));
    client.on("error", () => client.destroy());
    let held = Buffer.alloc(0);
    let stage = 0;
    client.on("data", (chunk) => {
      if (stage === 2) return;
      held = Buffer.concat([held, chunk]);
      if (stage === 0) {
        if (held.length < 2 || held.length < 2 + (held[1] ?? 0)) return;
        held = held.subarray(2 + (held[1] ?? 0));
        stage = 1;
        client.write(Buffer.from([5, 0]));
      }
      if (stage === 1) {
        if (held.length < 5) return;
        const kind = held[3];
        // Only a domain name: an address the client resolved itself is no tailnet-only name.
        if (kind !== 3) {
          client.end(Buffer.from([5, 8, 0, 1, 0, 0, 0, 0, 0, 0]));
          return;
        }
        const length = held[4] ?? 0;
        if (held.length < 5 + length + 2) return;
        const host = held.subarray(5, 5 + length).toString("utf8");
        const wanted = held.readUInt16BE(5 + length);
        const target = names[host];
        stage = 2;
        if (target === undefined) {
          seen.push({ host, port: wanted, reached: false });
          client.end(Buffer.from([5, 4, 0, 1, 0, 0, 0, 0, 0, 0]));
          return;
        }
        seen.push({ host, port: wanted, reached: true });
        const onward = connect(target, "127.0.0.1");
        open.add(onward);
        onward.on("close", () => open.delete(onward));
        onward.on("error", () => client.destroy());
        onward.on("connect", () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          client.pipe(onward);
          onward.pipe(client);
        });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const script = join(dir, "client.cjs");
  const record = join(dir, "helper-runs");
  writeFileSync(script, CLIENT);
  writeFileSync(record, "");
  // A stand-in named and called as `nc -X 5 -x host:port %h %p`, which is what the run keeps.
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const nc = join(bin, "nc");
  writeFileSync(
    nc,
    [
      "#!/bin/sh",
      'while getopts "X:x:" o; do case $o in x) via=${OPTARG##*:};; esac; done',
      "shift $((OPTIND - 1))",
      `exec ${shellWord(process.execPath)} ${shellWord(script)} "$via" "$1" "$2" ${shellWord(record)}`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  return {
    port,
    command: `${nc} -X 5 -x 127.0.0.1:${port} %h %p`,
    otherCommand: [process.execPath, script, String(port), "%h", "%p", record]
      .map(shellWord)
      .join(" "),
    requests: () => [...seen],
    helperRuns: () =>
      existsSync(record)
        ? readFileSync(record, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : [],
    stop: async () => {
      for (const socket of open) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
