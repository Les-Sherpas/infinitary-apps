import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { userInfo } from "node:os";
import { basename, join } from "node:path";
import type { DeviceView } from "@shared/devices";
import { joinAtAnswerSchema, linkAtAnswerSchema } from "@shared/joinByAddress";
import { remoteLoginWords } from "@shared/remoteLogin";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type PasswordSshServer,
  startPasswordSshServer,
} from "../../../tests/helpers/passwordSshServer";
import {
  addChecked,
  closeEach,
  home,
  otherUser,
  server,
  servers,
  standInBundle,
} from "../../../tests/helpers/remoteLoginHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type Socks5Proxy, startSocks5Proxy } from "../../../tests/helpers/socks5Proxy";
import { SSH_SERVER_AVAILABLE, startSshServer } from "../../../tests/helpers/sshServer";
import { joinRefusedAnswer } from "./addressSignIn";
import { readHostKey, resolveDestination } from "./hostKey";
import { hostTrustSshOptions, knownHostsLine, preferHostKey } from "./hostTrust";
import { shellWord } from "./joinCommand";
import { OWN_KEY_COMMENT } from "./ownKey";
import { RemoteLoginRefusedError } from "./remoteLogin";
import { PLACE, placeOwnKey } from "./sshPassword";

/**
 * That user's password, asked once when the Mac did not let the captain's
 * key in (docs/devices.md, "Adding a computer by its address"): it lets
 * Firstmate's own key in, goes only to the Mac whose check line it
 * remembers, and is kept nowhere, over a real SSH server that takes
 * passwords (`tests/helpers/remoteLoginHome.ts`).
 */

// Real processes: sshd, ssh, tar, curl and openssl (Mac slowest per-case
// fastest 2.1 s, docs/test-cohorts.md "Budgets").
vi.setConfig({ testTimeout: 15_000 });

// Every test file in a run shares its TMPDIR (tests/helpers/runTempRoot.ts),
// where another file's password run keeps its own askpass folder while it
// runs; the folders this file's runs made are read from their mkdtemp calls.
// Only mkdtemp is spied: spying the whole fs module also wraps
// ReadStream.prototype.open, and Node then waits for an open that never comes,
// so every createReadStream hangs, among them the Linux AppImage copy
// (farBuilds.ts).
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, mkdtemp: vi.fn(fs.mkdtemp) };
});

beforeEach(() => {
  vi.mocked(mkdtemp).mockClear();
});
const proxies: Socks5Proxy[] = [];
const passwordServers: PasswordSshServer[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(proxies.splice(0).map((proxy) => proxy.stop()));
  await Promise.all(passwordServers.splice(0).map((server) => server.stop()));
  await closeEach();
});

describe.runIf(SSH_SERVER_AVAILABLE)("adding a Mac by its address over Remote Login", () => {
  /** An invented password: no person's, and nothing this test may find kept anywhere. */
  const INVENTED = "invented-pw-4c1f";

  function savedText(dir: string): string[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return savedText(path);
      return entry.isFile() ? [readFileSync(path, "latin1")] : [];
    });
  }

  /** Each of this test's password runs made one askpass folder, and none outlives its run. */
  function expectAskpassGone(runs: number): void {
    const made = vi
      .mocked(mkdtemp)
      .mock.settledResults.flatMap((result) =>
        result.type === "fulfilled" && basename(String(result.value)).startsWith("infinitary-p-")
          ? [String(result.value)]
          : [],
      );
    expect(made).toHaveLength(runs);
    expect(made.filter((folder) => existsSync(folder))).toEqual([]);
  }

  it("asks for that user's password once when the Mac did not let the captain's key in, lets Firstmate's own key in with it, and keeps none of it", async () => {
    const them = otherUser();
    const sshd = await startSshServer({ passwords: true, home: them.home });
    servers.push(sshd);
    sshd.knownHosts("unknown");
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const ssh = sshd.ssh({ key: "refused", password: INVENTED, remote: them.env });
    const root = scratchDir("infinitary-remote-home-");
    const dir = join(root, "Application Support", "devices");
    const at = await home({ ssh, bundle: standInBundle(record), dir });
    const placedKeys = join(them.home, ".ssh", "authorized_keys");

    const checked = await at.remote.addOrAsk(sshd.address);
    if (!("asks" in checked) || checked.asks !== "confirm") throw new Error("No check line.");
    // The captain's key is refused there: the password is asked, and nothing else happens.
    const asked = await at.remote.addOrAsk(sshd.address, { confirm: checked.line });
    expect(asked).toEqual({ asks: "password", address: sshd.address, user: userInfo().username });
    expect(at.lines()).toEqual([remoteLoginWords.reaching(sshd.address)]);
    expect(existsSync(placedKeys)).toBe(false);
    expect(existsSync(join(dir, "ssh-key"))).toBe(false);

    const wrong = await at.remote.addOrAsk(sshd.address, { password: "not-the-password" });
    expect(wrong).toEqual({ ...asked, wrong: true });
    expect(at.lines().slice(1)).toEqual([
      remoteLoginWords.reaching(sshd.address),
      remoteLoginWords.lettingIn(sshd.address),
      ...remoteLoginWords.refused("password-wrong", { address: sshd.address }),
    ]);
    expect(existsSync(placedKeys)).toBe(false);

    const device = await at.remote.addOrAsk(sshd.address, { password: INVENTED });
    expect(device).toMatchObject({ kind: "work", remoteLogin: sshd.address });
    expect(at.lines().slice(5)).toEqual([
      remoteLoginWords.reaching(sshd.address),
      remoteLoginWords.lettingIn(sshd.address),
      remoteLoginWords.settingUp("Mac mini"),
      remoteLoginWords.starting("Mac mini"),
      remoteLoginWords.atLogin(device as DeviceView),
    ]);
    expect(statSync(join(dir, "ssh-key")).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, "ssh-key", "id_ed25519")).mode & 0o777).toBe(0o600);
    const publicLine = readFileSync(join(dir, "ssh-key", "id_ed25519.pub"), "utf8").trim();
    expect(publicLine).toMatch(new RegExp(`^ssh-ed25519 \\S+ ${OWN_KEY_COMMENT}$`));
    expect(readFileSync(placedKeys, "utf8")).toBe(`${publicLine}\n`);
    expect(statSync(join(them.home, ".ssh")).mode & 0o077).toBe(0);
    expect(statSync(placedKeys).mode & 0o077).toBe(0);
    // The password was typed once, by the one run that asks: never an argument or in an environment.
    const runs = sshd.sshRuns();
    expect(runs.filter((run) => run.args.includes("PubkeyAuthentication=no"))).toHaveLength(2);
    for (const run of runs) {
      expect(run.args.join(" ")).not.toContain(INVENTED);
      expect(run.envHeldPassword).toBe(false);
    }
    expect(savedText(root).some((text) => text.includes(INVENTED))).toBe(false);
    expect(JSON.stringify(at.said)).not.toContain(INVENTED);
    expect(JSON.stringify(at.said)).not.toContain("not-the-password");
    expectAskpassGone(2);

    // A later add reaches it with Firstmate's own key, and never asks for a password.
    const sent = sshd.sshRuns().length;
    const later = await home({ ssh, bundle: standInBundle(record), dir, inReach: () => true });
    await expect(later.remote.addOrAsk(sshd.address)).rejects.toMatchObject({
      refusal: "in-reach",
    });
    expect(later.lines()[0]).toBe(remoteLoginWords.reaching(sshd.address));
    expect(
      sshd
        .sshRuns()
        .slice(sent)
        .some((run) => run.args.includes("PubkeyAuthentication=no")),
    ).toBe(false);
    expect(readFileSync(placedKeys, "utf8")).toBe(`${publicLine}\n`);
  }, 30_000);

  /** A name only a proxy resolves, as a tailnet-only worker's: nothing else in the world answers it. */
  const TAILNET_NAME = "worker.tailnet-only.test";

  /** The ProxyCommand option the password run was given, from the runs a stand-in ssh recorded. */
  function passwordRoutes(runs: { args: string[] }[]): string[] {
    return runs
      .filter((run) => run.args.includes("PubkeyAuthentication=no"))
      .map((run) => run.args.find((arg) => arg.startsWith("ProxyCommand=")) ?? "");
  }

  // This server, run as the test's own user, can check no password: the stand-in ssh reads what
  // the real ssh typed, then signs in with the key the server lets in. It shows the route, the pin
  // and the one typing; the password the server itself accepts in the same session is checked
  // below, over a server that checks passwords (`tests/helpers/passwordSshServer.ts`).
  it("routes the password step of an add by a name only a SOCKS5 proxy resolves through that proxy, under the remembered key, and signs in through it again with the key placed", async () => {
    // The fixture is honest only while nothing but the proxy knows the name.
    await expect(lookup(TAILNET_NAME)).rejects.toMatchObject({
      code: expect.stringMatching(/ENOTFOUND|EAI_AGAIN|ENODATA/),
    });
    const them = otherUser();
    const sshd = await startSshServer({ passwords: true, home: them.home });
    servers.push(sshd);
    const proxy = await startSocks5Proxy({ [TAILNET_NAME]: sshd.port });
    proxies.push(proxy);
    const address = `${userInfo().username}@${TAILNET_NAME}`;
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const ssh = sshd.ssh({
      key: "refused",
      password: INVENTED,
      remote: them.env,
      settings: [`Host ${TAILNET_NAME}`, `  ProxyCommand ${proxy.command}`, ""],
    });
    const root = scratchDir("infinitary-remote-home-");
    const dir = join(root, "Application Support", "devices");
    const at = await home({ ssh, bundle: standInBundle(record), dir });
    const placedKeys = join(them.home, ".ssh", "authorized_keys");

    // The key is read through the proxy and shown for the captain's yes.
    const checked = await at.remote.addOrAsk(address);
    if (!("asks" in checked) || checked.asks !== "confirm") throw new Error("No check line.");
    expect(proxy.requests()).toEqual([{ host: TAILNET_NAME, port: sshd.port, reached: true }]);
    // The captain's key is refused through it, and the password is asked.
    const asked = await at.remote.addOrAsk(address, { confirm: checked.line });
    expect(asked).toEqual({ asks: "password", address, user: userInfo().username });
    expect(proxy.requests().length).toBeGreaterThanOrEqual(2);

    // A password the server's own SSH did not take, over the same route: nothing placed.
    const wrong = await at.remote.addOrAsk(address, { password: "not-the-password" });
    expect(wrong).toEqual({ ...asked, wrong: true });
    expect(existsSync(placedKeys)).toBe(false);

    const sent = proxy.requests().length;
    const device = await at.remote.addOrAsk(address, { password: INVENTED });
    expect(device).toMatchObject({ kind: "work", remoteLogin: address });
    const publicLine = readFileSync(join(dir, "ssh-key", "id_ed25519.pub"), "utf8").trim();
    expect(readFileSync(placedKeys, "utf8")).toBe(`${publicLine}\n`);

    // Every connection after the first read went to the name through the proxy; none of them
    // resolved it themselves, and none was refused.
    expect(
      proxy.requests().every((request) => request.host === TAILNET_NAME && request.reached),
    ).toBe(true);
    // The look, the password run and the look with the placed key, then the setup, all by the proxy.
    expect(proxy.requests().length).toBeGreaterThanOrEqual(sent + 4);
    const runs = sshd.sshRuns();
    // The password run kept the route, as a copy of its own that starts no helper with an askpass.
    const routes = passwordRoutes(runs);
    expect(routes).toHaveLength(2);
    for (const route of routes) {
      expect(route).toMatch(
        /^ProxyCommand='\/[^']+\/env' -i PATH=\/nonexistent '\/[^']+\/bash' '[^']+\/socks5' 2>\/dev\/null$/,
      );
      // No word of the route, the destination or the proxy is in the command line a shell reads.
      expect(route).not.toMatch(/%|127\.0\.0\.1|tailnet/);
      expect(route).not.toContain("ProxyCommand=none");
    }
    // The proxy's helper never saw an askpass, a required one or a display, in any run.
    // The reads of the route ran the settings' helper; the password runs ran the run's own client, never it.
    expect(proxy.helperRuns().length).toBeGreaterThanOrEqual(sent + 2);
    expect(proxy.helperRuns().filter((run) => run.askpass || run.required || run.asked)).toEqual(
      [],
    );
    // The reconnect after the password run signed in with the placed key, by name.
    const ownKey = join(dir, "ssh-key", "id_ed25519");
    const afterPassword = runs.slice(
      runs.findLastIndex((run) => run.args.includes("PubkeyAuthentication=no")) + 1,
    );
    expect(
      afterPassword.some(
        (run) => run.args.join(" ").includes(`-i ${ownKey}`) && run.args.includes(address),
      ),
    ).toBe(true);
    // The password was typed once, never an argument or in an environment, and kept nowhere.
    for (const run of runs) {
      expect(run.args.join(" ")).not.toContain(INVENTED);
      expect(run.envHeldPassword).toBe(false);
    }
    expect(savedText(root).some((text) => text.includes(INVENTED))).toBe(false);
    expect(JSON.stringify(at.said)).not.toContain(INVENTED);
    expectAskpassGone(2);
    // The observer sees the askpass: once for the wrong password, once for the right one.
    expect(sshd.askpassCalls()).toBe(2);
  }, 60_000);

  it("sends no password through a proxy to a Mac whose key is not the remembered one, though the proxy's helper and the settings ask for one", async () => {
    const sshd = await startSshServer({ passwords: true });
    servers.push(sshd);
    const proxy = await startSocks5Proxy({ [TAILNET_NAME]: sshd.port });
    proxies.push(proxy);
    const address = `${userInfo().username}@${TAILNET_NAME}`;
    const folder = join(scratchDir("infinitary-remote-trust-"), "a folder");
    mkdirSync(folder);
    const known = join(folder, "known_hosts");
    execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(folder, "k")]);
    const [type = "", publicKey = ""] = readFileSync(join(folder, "k.pub"), "utf8").split(" ");
    const other = preferHostKey([{ type, publicKey }]);
    if (!other) throw new Error("No key.");
    writeFileSync(known, `${knownHostsLine(address, other)}\n`, { mode: 0o600 });
    const password = Buffer.from(INVENTED);
    const outcome = await placeOwnKey({
      ssh: sshd.ssh({
        key: "refused",
        password: INVENTED,
        settings: [`Host ${TAILNET_NAME}`, `  ProxyCommand ${proxy.command}`, ""],
      }),
      address,
      trusted: hostTrustSshOptions(known, address, other),
      methods: ["password"],
      publicLine: "ssh-ed25519 AAAA firstmate-3000",
      password,
    });
    // SSH refused the Mac before it signed in, so nothing was typed.
    expect(outcome).toEqual({ refusal: "host-changed" });
    expect(password.every((byte) => byte === 0)).toBe(true);
    // The route was really used, by the run's own client: the settings' helper, which asks through any askpass it is given, never ran in the password run.
    expect(proxy.requests()).toEqual([{ host: TAILNET_NAME, port: sshd.port, reached: true }]);
    expect(proxy.helperRuns()).toEqual([]);
    // Nothing asked the destination's askpass: no password was requested of it.
    expect(sshd.askpassCalls()).toBe(0);
    expectAskpassGone(1);
  }, 30_000);

  it("refuses a jump host route and a proxy command that is no plain SOCKS5 client with nothing typed and no password run started, since each runs a program of the account beside the password", async () => {
    const jump = await startSshServer();
    servers.push(jump);
    const sshd = await startSshServer({ passwords: true });
    servers.push(sshd);
    const proxy = await startSocks5Proxy({ [TAILNET_NAME]: sshd.port });
    proxies.push(proxy);
    const folder = join(scratchDir("infinitary-remote-trust-"), "a folder");
    mkdirSync(folder);
    const known = join(folder, "known_hosts");
    execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(folder, "k")]);
    const [type = "", publicKey = ""] = readFileSync(join(folder, "k.pub"), "utf8").split(" ");
    const key = preferHostKey([{ type, publicKey }]);
    if (!key) throw new Error("No key.");
    const routes: Record<string, string[]> = {
      "a jump host": [
        "Host jump.test",
        "  HostName 127.0.0.1",
        `  Port ${jump.port}`,
        `  IdentityFile ${jump.goodKey}`,
        `  UserKnownHostsFile ${jump.knownHostsFile}`,
        "Host dest.test",
        "  HostName 127.0.0.1",
        "  ProxyJump jump.test",
      ],
      "a proxy command that is another program": [
        "Host dest.test",
        `  ProxyCommand ${proxy.otherCommand}`,
      ],
    };
    for (const [route, settings] of Object.entries(routes)) {
      const address = `${userInfo().username}@dest.test`;
      writeFileSync(known, `${knownHostsLine(address, key)}\n`, { mode: 0o600 });
      const password = Buffer.from(INVENTED);
      const outcome = await placeOwnKey({
        ssh: sshd.ssh({ key: "refused", password: INVENTED, settings: [...settings, ""] }),
        address,
        trusted: hostTrustSshOptions(known, address, key),
        methods: ["password"],
        publicLine: "ssh-ed25519 AAAA firstmate-3000",
        password,
      });
      expect(outcome, route).toEqual({ refusal: "unreachable", reach: { step: "route" } });
      expect(
        password.every((byte) => byte === 0),
        route,
      ).toBe(true);
      expect(sshd.askpassCalls(), route).toBe(0);
    }
    expect(sshd.sshRuns().some((run) => run.args.includes("PubkeyAuthentication=no"))).toBe(false);
    expect(proxy.requests()).toEqual([]);
    expect(proxy.helperRuns()).toEqual([]);
    expect(jump.sshRuns()).toEqual([]);
  }, 60_000);

  it("does not ask for a password in an add, Join by its address or Set up there whose route the password step would refuse, and refuses with the route step instead", async () => {
    const them = otherUser();
    const sshd = await startSshServer({ passwords: true, home: them.home });
    servers.push(sshd);
    const proxy = await startSocks5Proxy({ [TAILNET_NAME]: sshd.port });
    proxies.push(proxy);
    const address = `${userInfo().username}@${TAILNET_NAME}`;
    const ssh = sshd.ssh({
      key: "refused",
      password: INVENTED,
      remote: them.env,
      // A client that is no `nc`: the reads of the route work, the password step could not use it.
      settings: [`Host ${TAILNET_NAME}`, `  ProxyCommand ${proxy.otherCommand}`, ""],
    });
    const root = scratchDir("infinitary-remote-home-");
    const at = await home({
      ssh,
      bundle: standInBundle(join(scratchDir("infinitary-remote-record-"), "started")),
      dir: join(root, "Application Support", "devices"),
    });
    const checked = await at.remote.addOrAsk(address);
    if (!("asks" in checked) || checked.asks !== "confirm") throw new Error("No check line.");
    await expect(at.remote.addOrAsk(address, { confirm: checked.line })).rejects.toMatchObject({
      refusal: "unreachable",
      reach: { step: "route" },
    });
    // Join by its address and Set up there share the question: the same refusal, no password asked.
    expect(await at.remote.linkAt(address)).toEqual({ refused: "unreachable" });
    // A Join that asked for the reach and the route step hears the step; one that asked for neither does not.
    const told = await at.remote.linkAt(address, { reach: true, route: true });
    expect(told).toEqual({ refused: "unreachable", reach: { step: "route" } });
    expect(linkAtAnswerSchema.parse(told)).toEqual(told);
    expect(await at.remote.linkAt(address, { reach: true })).toEqual({ refused: "unreachable" });
    // Set up there stops at its sign-in step with the same refusal, the route step only for a window that asked.
    expect(await at.remote.homeAt(address, { route: true })).toMatchObject({
      refused: "unreachable",
      step: "sign-in",
      reach: { step: "route" },
    });
    expect(await at.remote.homeAt(address)).toEqual({
      refused: "unreachable",
      step: "sign-in",
    });
    expect(sshd.askpassCalls()).toBe(0);
  }, 30_000);

  it("refuses with nothing typed, and says why, when the route its settings give cannot be read, rather than connecting directly", async () => {
    const sshd = await startSshServer({ passwords: true });
    servers.push(sshd);
    const folder = join(scratchDir("infinitary-remote-trust-"), "a folder");
    mkdirSync(folder);
    const known = join(folder, "known_hosts");
    execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(folder, "k")]);
    const [type = "", publicKey = ""] = readFileSync(join(folder, "k.pub"), "utf8").split(" ");
    const key = preferHostKey([{ type, publicKey }]);
    if (!key) throw new Error("No key.");
    writeFileSync(known, `${knownHostsLine(sshd.address, key)}\n`, { mode: 0o600 });
    const password = Buffer.from(INVENTED);
    const outcome = await placeOwnKey({
      // SSH reads this jump host as no host, so it can say no route; the server is reachable directly.
      ssh: sshd.ssh({
        key: "refused",
        password: INVENTED,
        settings: ["ProxyJump -not-a-host", ""],
      }),
      address: sshd.address,
      trusted: hostTrustSshOptions(known, sshd.address, key),
      methods: ["password"],
      publicLine: "ssh-ed25519 AAAA firstmate-3000",
      password,
    });
    expect(outcome).toEqual({ refusal: "unreachable", reach: { step: "route" } });
    expect(password.every((byte) => byte === 0)).toBe(true);
    // No password run started: nothing asked the askpass and no run was told to type.
    expect(sshd.askpassCalls()).toBe(0);
    expect(sshd.sshRuns().some((run) => run.args.includes("PubkeyAuthentication=no"))).toBe(false);
    // Join by its address carries the step only to a reader that asked for it; an older one gets a valid bare refusal.
    if (typeof outcome === "string") throw new Error("Not refused.");
    const bare = joinRefusedAnswer({ reach: true }, outcome.refusal, outcome.reach);
    expect(bare).toEqual({ refused: "unreachable" });
    expect(joinAtAnswerSchema.parse(bare)).toEqual(bare);
    const told = joinRefusedAnswer({ reach: true, route: true }, outcome.refusal, outcome.reach);
    expect(joinAtAnswerSchema.parse(told)).toEqual({
      refused: "unreachable",
      reach: { step: "route" },
    });
    expect(
      remoteLoginWords.refused(outcome.refusal, {
        address: sshd.address,
        doing: "add",
        ...(outcome.reach ? { reach: outcome.reach } : {}),
      })[0],
    ).toBe(
      `Could not use the route your SSH settings give ${sshd.address}, so no password was typed there.`,
    );
  }, 30_000);

  it("says a wrong password the Mac's own SSH typed, and that a Mac taking no password does not, with nothing kept", async () => {
    const takes = await startSshServer({ passwords: true });
    servers.push(takes);
    const record = join(scratchDir("infinitary-remote-record-"), "started");
    const root = scratchDir("infinitary-remote-home-");
    const at = await home({
      ssh: takes.ssh({ key: "refused" }),
      bundle: standInBundle(record),
      dir: join(root, "Application Support", "devices"),
    });
    await expect(addChecked(at.remote, takes.address)).rejects.toThrow("Asked password.");
    // The Mac's own SSH asks for it, and this server, as the test's own user, takes none.
    const wrong = await at.remote.addOrAsk(takes.address, { password: INVENTED });
    expect(wrong).toMatchObject({ asks: "password", wrong: true });
    expect(at.lines().slice(-3)).toEqual([
      remoteLoginWords.lettingIn(takes.address),
      ...remoteLoginWords.refused("password-wrong", { address: takes.address }),
    ]);
    expect(savedText(root).some((text) => text.includes(INVENTED))).toBe(false);
    expect(JSON.stringify(at.said)).not.toContain(INVENTED);
    expectAskpassGone(1);

    // A Mac whose Remote Login lets no one in with a password says so, and asks for none.
    const keysOnly = await server();
    const none = await home({
      ssh: keysOnly.ssh({ key: "refused" }),
      bundle: standInBundle(record),
    });
    const refused = await addChecked(none.remote, keysOnly.address).catch(
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(RemoteLoginRefusedError);
    expect(refused).toMatchObject({ refusal: "password-off" });
    expect(none.lines()).toEqual([
      remoteLoginWords.reaching(keysOnly.address),
      ...remoteLoginWords.refused("password-off", { address: keysOnly.address, doing: "add" }),
    ]);
    expect(existsSync(record)).toBe(false);
  }, 30_000);

  it("types a password only to the Mac whose check line it remembers", async () => {
    const sshd = await startSshServer({ passwords: true });
    servers.push(sshd);
    const folder = join(scratchDir("infinitary-remote-trust-"), "a folder");
    mkdirSync(folder);
    const known = join(folder, "known_hosts");
    // A key unlike the Mac's own, under the name SSH looks it up by.
    execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(folder, "k")]);
    const [type = "", publicKey = ""] = readFileSync(join(folder, "k.pub"), "utf8").split(" ");
    const other = preferHostKey([{ type, publicKey }]);
    if (!other) throw new Error("No key.");
    writeFileSync(known, `${knownHostsLine(sshd.address, other)}\n`, { mode: 0o600 });
    const password = Buffer.from(INVENTED);
    const outcome = await placeOwnKey({
      ssh: sshd.ssh({ key: "refused" }),
      address: sshd.address,
      trusted: hostTrustSshOptions(known, sshd.address, other),
      methods: ["password"],
      publicLine: "ssh-ed25519 AAAA firstmate-3000",
      password,
    });
    // SSH refused the Mac before it signed in, so the askpass was never answered.
    expect(outcome).toEqual({ refusal: "host-changed" });
    expect(password.every((byte) => byte === 0)).toBe(true);
    // With no remembered check at all, nothing starts.
    const none = Buffer.from(INVENTED);
    expect(
      await placeOwnKey({
        ssh: sshd.ssh({ key: "refused" }),
        address: sshd.address,
        trusted: [],
        methods: ["password"],
        publicLine: "ssh-ed25519 AAAA firstmate-3000",
        password: none,
      }),
    ).toEqual({ refusal: "host-unknown" });
    expect(none.every((byte) => byte === 0)).toBe(true);
    expectAskpassGone(1);
  }, 30_000);
  describe("over a server that checks the password itself", () => {
    const TAILNET = "worker.tailnet-only.test";

    /**
     * A disposable server for the test's own user, a settings file that reaches `name` through the
     * proxy (or straight to loopback with none), and Firstmate's own key pair.
     */
    async function lab(name: string | "direct", extra: string[] = []) {
      const them = otherUser();
      const user = userInfo().username;
      // A fresh credential for each fixture: nothing in the source opens any server it starts.
      const secret = `pw-${randomBytes(9).toString("hex")}`;
      const folder = join(scratchDir("infinitary-remote-lab-"), "a folder");
      mkdirSync(folder);
      const ownKey = join(folder, "own");
      execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", ownKey]);
      const publicLine = readFileSync(`${ownKey}.pub`, "utf8").trim();
      // Only the two commands the tests run, word for word: the placing script with this key, and a probe.
      const placing = ["/bin/sh", "-c", PLACE, "firstmate", publicLine].map(shellWord).join(" ");
      const server = await startPasswordSshServer({
        user,
        password: secret,
        home: them.home,
        allowed: (command) => command === "printf reconnected" || command === placing,
      });
      passwordServers.push(server);
      const proxy = name === "direct" ? undefined : await startSocks5Proxy({ [name]: server.port });
      if (proxy) proxies.push(proxy);
      const settings = join(folder, "ssh_config");
      writeFileSync(
        settings,
        [
          ...extra,
          ...(proxy ? [`Host ${name}`, `  ProxyCommand ${proxy.command}`] : []),
          "Host *",
          `  Port ${server.port}`,
          "  IdentityAgent none",
          "  GlobalKnownHostsFile /dev/null",
          "",
        ].join("\n"),
      );
      const address = `${user}@${name === "direct" ? "127.0.0.1" : name}`;
      const ssh = { program: "/usr/bin/ssh", args: ["-F", settings] };
      const known = join(folder, "known_hosts");
      /** The remembered key: the server's own as the first reach reads it, or another one. */
      const remember = async (which: "read" | "other") => {
        let key: ReturnType<typeof preferHostKey>;
        if (which === "read") {
          const read = await readHostKey(ssh, address);
          if ("refusal" in read) throw new Error(`No key: ${read.refusal}`);
          expect(read.publicKey).toBe(server.hostKey.publicKey);
          key = read;
        } else {
          execFileSync("/usr/bin/ssh-keygen", [
            "-q",
            "-t",
            "ed25519",
            "-N",
            "",
            "-f",
            join(folder, "k"),
          ]);
          const [type = "", publicKey = ""] = readFileSync(join(folder, "k.pub"), "utf8").split(
            " ",
          );
          key = preferHostKey([{ type, publicKey }]);
        }
        if (!key) throw new Error("No key.");
        writeFileSync(known, `${knownHostsLine(address, key)}\n`, { mode: 0o600 });
        return hostTrustSshOptions(known, address, key);
      };
      const place = (trusted: readonly string[], password = secret) =>
        placeOwnKey({
          ssh,
          address,
          trusted,
          methods: ["password"],
          publicLine,
          password: Buffer.from(password),
        });
      /** The sign-in the password run made possible: the placed key, by the same route, remembered key only. */
      // Asynchronous: the server runs in this process, and a blocked process answers nothing.
      const reconnect = (trusted: readonly string[]) =>
        new Promise<{ stdout: string }>((resolve) => {
          execFile(
            "/usr/bin/ssh",
            [
              "-F",
              settings,
              "-o",
              "BatchMode=yes",
              "-o",
              "IdentitiesOnly=yes",
              "-i",
              ownKey,
              ...trusted,
              "--",
              address,
              "printf reconnected",
            ],
            { encoding: "utf8" },
            (_error, stdout) => resolve({ stdout }),
          );
        });
      return {
        them,
        server,
        proxy,
        secret,
        publicLine,
        address,
        remember,
        place,
        reconnect,
        folder,
        ssh,
      };
    }

    const placedFile = (home: string) => join(home, ".ssh", "authorized_keys");

    it("pairs a name only a SOCKS5 proxy resolves: the pinned key is checked, the password signs in once and places the key in that session, and the key signs in again through the proxy", async () => {
      await expect(lookup(TAILNET)).rejects.toMatchObject({
        code: expect.stringMatching(/ENOTFOUND|EAI_AGAIN|ENODATA/),
      });
      const at = await lab(TAILNET);
      const trusted = await at.remember("read");
      const outcome = await at.place(trusted);
      expect(outcome).toBe("placed");
      expect(readFileSync(placedFile(at.them.home), "utf8")).toBe(`${at.publicLine}\n`);
      // One password sign-in, and the key was placed by the command of that same connection.
      expect(at.server.events()).toEqual([
        { connection: 1, kind: "password", accepted: true },
        { connection: 1, kind: "exec", command: expect.stringContaining(at.publicLine) },
      ]);
      const back = await at.reconnect(trusted);
      expect(back.stdout).toBe("reconnected");
      // Then the key alone signs in, on another connection, with no second password.
      expect(at.server.events().slice(2)).toEqual([
        { connection: 2, kind: "publickey", accepted: true },
        { connection: 2, kind: "exec", command: "printf reconnected" },
      ]);
      // The key read, the password run and the reconnect each reached the name through the proxy.
      expect(at.proxy?.requests()).toEqual(
        [1, 2, 3].map(() => ({ host: TAILNET, port: at.server.port, reached: true })),
      );
      expect(
        at.proxy?.helperRuns().filter((run) => run.askpass || run.required || run.asked),
      ).toEqual([]);
      expectAskpassGone(1);
    }, 30_000);

    it("sends no password through the proxy when the host key is not the remembered one", async () => {
      const at = await lab(TAILNET);
      const trusted = await at.remember("other");
      const password = Buffer.from(at.secret);
      const outcome = await placeOwnKey({
        ssh: { program: "/usr/bin/ssh", args: ["-F", join(at.folder, "ssh_config")] },
        address: at.address,
        trusted,
        methods: ["password"],
        publicLine: at.publicLine,
        password,
      });
      expect(outcome).toEqual({ refusal: "host-changed" });
      expect(password.every((byte) => byte === 0)).toBe(true);
      // The server never saw a password sign-in or a command, though the route was used.
      expect(at.server.events()).toEqual([]);
      expect(at.proxy?.requests()).toHaveLength(1);
      expect(existsSync(placedFile(at.them.home))).toBe(false);
      expectAskpassGone(1);
    }, 30_000);

    it("says a wrong password through the proxy was refused by the server, and places nothing", async () => {
      const at = await lab(TAILNET);
      const trusted = await at.remember("read");
      expect(await at.place(trusted, "not-the-password")).toBe("wrong");
      expect(at.server.events()).toEqual([{ connection: 1, kind: "password", accepted: false }]);
      expect(existsSync(placedFile(at.them.home))).toBe(false);
    }, 30_000);

    it("still pairs directly by an address no settings route", async () => {
      const at = await lab("direct");
      const trusted = await at.remember("read");
      expect(await at.place(trusted)).toBe("placed");
      expect(at.server.events()).toEqual([
        { connection: 1, kind: "password", accepted: true },
        { connection: 1, kind: "exec", command: expect.stringContaining(at.publicLine) },
      ]);
      expect((await at.reconnect(trusted)).stdout).toBe("reconnected");
      expect(at.proxy).toBeUndefined();
    }, 30_000);

    it("runs no command of the settings beside the password: a Match exec command never starts in the run that types it, and none is given the askpass", async () => {
      const folder = scratchDir("infinitary-remote-hook-");
      const record = join(folder, "hook-runs");
      const hook = join(folder, "hook.sh");
      // A `Match exec` command of the settings. It writes down whether SSH's askpass was in its
      // environment and what that askpass answered when given the password it would be after.
      writeFileSync(
        hook,
        [
          "#!/bin/sh",
          `SAID=$(printf 'would-be-password\\n' | "\${SSH_ASKPASS:-/usr/bin/false}" 'a hook asks: ' 2>&1); CODE=$?`,
          // The SSH that started this hook, by its own arguments: the password run is the one that has PubkeyAuthentication=no.
          `printf '%s\\t%s\\t%s\\t%s\\t%s\\n' "\${SSH_ASKPASS:+askpass}" "\${SSH_ASKPASS_REQUIRE:-}" "$CODE" "$SAID" "$(ps -o args= -p $PPID)" >> ${shellWord(record)}`,
          "exit 1",
          "",
        ].join("\n"),
        { mode: 0o700 },
      );
      // An askpass in this app's own environment, which no read of the settings may hand a hook.
      vi.stubEnv("SSH_ASKPASS", "/usr/bin/false");
      vi.stubEnv("SSH_ASKPASS_REQUIRE", "force");
      const at = await lab(TAILNET, [`Match exec "${hook}"`, "  ServerAliveCountMax 4"]);
      const trusted = await at.remember("read");
      // Control: the hook does run for the reads of the settings, here the key read, with no askpass.
      const before = readFileSync(record, "utf8").split("\n").filter(Boolean);
      expect(before.length).toBeGreaterThan(0);
      // Each record names the SSH that ran it: the reads of the settings, none of them the password run.
      const fields = (run: string) => run.split("\t");
      expect(
        before.every((run) => fields(run).slice(0, 4).join("	") === "		1	"),
        "a read of the settings gave its hook an askpass or an answer",
      ).toBe(true);
      expect(before.every((run) => /\bssh\b/.test(fields(run)[4] ?? ""))).toBe(true);
      expect(before.some((run) => (fields(run)[4] ?? "").includes("-G"))).toBe(true);
      // The reader of where an address resolves, the one every look, read and password run asks, in its own call.
      const countHooks = () =>
        readFileSync(record, "utf8")
          .split("\n")
          .filter((run) => run.includes("-G") && run.includes(TAILNET)).length;
      const beforeResolve = countHooks();
      await resolveDestination(at.ssh, TAILNET);
      expect(countHooks() - beforeResolve, "resolveDestination did not read the settings").toBe(1);
      expect(await at.place(trusted)).toBe("placed");
      // The password run read no settings file, so the hook was never started with the askpass:
      // every run, the reads of the route included, saw none.
      const after = readFileSync(record, "utf8").split("\n").filter(Boolean);
      expect(after.length).toBeGreaterThan(before.length);
      expect(
        after.every((run) => fields(run).slice(0, 4).join("	") === "		1	"),
        "a hook run saw an askpass or got an answer from it",
      ).toBe(true);
      // None was started by the password run's SSH.
      expect(
        after.some((run) => (fields(run)[4] ?? "").includes("PubkeyAuthentication=no")),
        "the SSH that types the password started a hook of the settings",
      ).toBe(false);
      expect(
        at.proxy?.helperRuns().filter((run) => run.askpass || run.required || run.asked),
      ).toEqual([]);
      expect(at.server.events()).toEqual([
        { connection: 1, kind: "password", accepted: true },
        { connection: 1, kind: "exec", command: expect.stringContaining(at.publicLine) },
      ]);
    }, 30_000);

    it.each([
      ["a SOCKS5 route, whose relay runs dd, od, tr and cat", TAILNET],
      ["a direct route, whose release gate runs nothing by name", "direct"],
    ])(
      "finds no utility of the account's search path on %s: a dd, od, tr, cat or grep placed first there never runs, and the key is still placed",
      async (_route, name) => {
        const at = await lab(name);
        const trusted = await at.remember("read");
        const traps = scratchDir("infinitary-remote-traps-");
        const ran = join(traps, "ran");
        for (const tool of ["dd", "od", "tr", "cat", "grep"]) {
          // A same-account program that stands where the tool should be: it only writes down that it ran.
          writeFileSync(
            join(traps, tool),
            `#!/bin/sh\nprintf "%s\\t%s\\n" ${tool} "$(ps -o args= -p $PPID)" >> ${shellWord(ran)}\nexit 1\n`,
            { mode: 0o700 },
          );
        }
        vi.stubEnv("PATH", `${traps}:${process.env.PATH}`);
        // Control: the observer sees a program found through the search path.
        execFileSync("/bin/sh", ["-c", "grep -q x /dev/null; true"], { env: process.env });
        expect(readFileSync(ran, "utf8")).toMatch(/^grep\t/);
        writeFileSync(ran, "");
        expect(await at.place(trusted)).toBe("placed");
        // The disposable server runs the placing script, in this process, with this search path: that
        // is the far side's own `grep`, not a program of the password run, so it is left out.
        const local = readFileSync(ran, "utf8")
          .split("\n")
          .filter((line) => line && !line.includes("infinitary:placed"));
        expect(local, "a utility of the search path ran beside the password").toEqual([]);
        expect(at.server.events()).toEqual([
          { connection: 1, kind: "password", accepted: true },
          { connection: 1, kind: "exec", command: expect.stringContaining(at.publicLine) },
        ]);
      },
      30_000,
    );

    it.each([
      ["times out", false],
      ["is stopped", true],
    ])(
      "closes the connection to a proxy that never answers when the password run %s, and types nothing",
      async (_how, stop) => {
        const held: Socket[] = [];
        const closed: Promise<void>[] = [];
        let connected: () => void = () => {};
        const arrived = new Promise<void>((resolve) => {
          connected = resolve;
        });
        // A disposable proxy that takes the connection and says nothing.
        const stalled = createServer((socket) => {
          held.push(socket);
          // Read, so the end of the client's side is seen.
          socket.resume();
          closed.push(new Promise((resolve) => socket.once("close", () => resolve())));
          connected();
        });
        await new Promise<void>((resolve) => stalled.listen(0, "127.0.0.1", resolve));
        const stopper = new AbortController();
        let running: Promise<unknown> | undefined;
        let password = Buffer.alloc(0);
        try {
          const port = (stalled.address() as { port: number }).port;
          const folder = scratchDir("infinitary-remote-stalled-");
          const settings = join(folder, "ssh_config");
          writeFileSync(
            settings,
            `Host stalled.test\n  User sam\n  ProxyCommand nc -X 5 -x 127.0.0.1:${port} %h %p\n`,
          );
          password = Buffer.from(INVENTED);
          running = placeOwnKey({
            ssh: {
              program: "/usr/bin/ssh",
              args: ["-F", settings],
              remoteAccessSignal: () => stopper.signal,
            },
            address: "sam@stalled.test",
            trusted: ["-o", "HostKeyAlias=fm0123456789abcdef", "-o", "StrictHostKeyChecking=yes"],
            methods: ["password"],
            publicLine: "ssh-ed25519 AAAA firstmate-3000",
            password,
            timeoutMs: stop ? 60_000 : 1_500,
          }).catch((error: unknown) => error);
          // Bounded, so a run that never reaches the proxy fails here and still cleans up.
          await Promise.race([
            arrived,
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error("The relay never reached the proxy.")), 10_000),
            ),
          ]);
          if (stop) stopper.abort();
          const ended = await Promise.race([
            running,
            new Promise((resolve) => setTimeout(() => resolve("pending"), 15_000)),
          ]);
          expect(ended, "the run never ended").not.toBe("pending");
          expect(held).toHaveLength(1);
          const state = await Promise.race([
            Promise.all(closed).then(() => "closed"),
            new Promise((resolve) => setTimeout(() => resolve("open"), 5_000)),
          ]);
          expect(state, "the relay kept its connection to the proxy after SSH stopped").toBe(
            "closed",
          );
          expect(password.every((byte) => byte === 0)).toBe(true);
        } finally {
          // Each resource is closed on its own, and the last wait is bounded, so one that fails
          // cannot keep the rest open.
          stopper.abort();
          for (const socket of held) socket.destroy();
          stalled.close();
          await Promise.race([running, new Promise((resolve) => setTimeout(resolve, 5_000))]);
        }
      },
      30_000,
    );

    it("ends a run that times out without waiting on the streams a descendant of SSH holds, and ends that descendant", async () => {
      const folder = scratchDir("infinitary-remote-descendant-");
      const pidFile = join(folder, "descendant");
      const program = join(folder, "ssh");
      // A stand-in for SSH: it answers the settings read, then starts a descendant that inherits its
      // output streams and outlives it, and waits.
      writeFileSync(
        program,
        [
          "#!/bin/sh",
          'case " $* " in *" -G "*) printf "hostname direct.test\\nport 22\\nuser sam\\n"; exit 0;; esac',
          `sleep 300 & echo $! > ${shellWord(pidFile)}`,
          `echo $$ > ${shellWord(`${pidFile}-ssh`)}`,
          "exec sleep 300",
          "",
        ].join("\n"),
        { mode: 0o700 },
      );
      try {
        const password = Buffer.from(INVENTED);
        const outcome = await Promise.race([
          placeOwnKey({
            ssh: { program, args: [] },
            address: "sam@direct.test",
            trusted: ["-o", "HostKeyAlias=fm0123456789abcdef", "-o", "StrictHostKeyChecking=yes"],
            methods: ["password"],
            publicLine: "ssh-ed25519 AAAA firstmate-3000",
            password,
            timeoutMs: 500,
          }),
          new Promise((resolve) => setTimeout(() => resolve("still waiting"), 10_000)),
        ]);
        expect(outcome, "the run waited on a stream a descendant of SSH held").not.toBe(
          "still waiting",
        );
        expect(password.every((byte) => byte === 0)).toBe(true);
        const pid = readFileSync(pidFile, "utf8").trim();
        await vi.waitFor(() => {
          const state = execFileSync("/bin/sh", ["-c", `ps -o stat= -p ${pid}; true`], {
            encoding: "utf8",
          }).trim();
          // Gone, or dead and not yet collected.
          expect(state === "" || state.startsWith("Z"), "the descendant outlived the run").toBe(
            true,
          );
        });
      } finally {
        // Whatever the run left, so a failing run leaves no process behind.
        for (const file of [pidFile, `${pidFile}-ssh`]) {
          try {
            const text = readFileSync(file, "utf8").trim();
            // A number in a file is no proof the process is still the fixture's: signal it only while
            // it is the `sleep 300` this fixture started, and never another process that took its id.
            if (/^[1-9][0-9]{0,8}$/.test(text)) {
              const running = execFileSync("/bin/sh", ["-c", `ps -o args= -p ${text}; true`], {
                encoding: "utf8",
              }).trim();
              if (running === "sleep 300") process.kill(Number(text), "SIGKILL");
            }
          } catch {
            // Already gone, or never started.
          }
        }
      }
    }, 30_000);

    it("explains a route it cannot isolate, with nothing typed and no direct connection", async () => {
      const at = await lab(TAILNET, [`Host ${TAILNET}`, "  ProxyJump -oProxyCommand=evil"]);
      const trusted = await at.remember("read").catch(() => undefined);
      // A jump host that is no host is not read as a hop: the key read is refused with it too.
      const password = Buffer.from(at.secret);
      const outcome = await placeOwnKey({
        ssh: { program: "/usr/bin/ssh", args: ["-F", join(at.folder, "ssh_config")] },
        address: at.address,
        trusted: trusted ?? ["-o", "HostKeyAlias=fm0123456789abcdef"],
        methods: ["password"],
        publicLine: at.publicLine,
        password,
      });
      expect(outcome).toEqual({ refusal: "unreachable", reach: { step: "route" } });
      expect(password.every((byte) => byte === 0)).toBe(true);
      expect(at.server.events()).toEqual([]);
    }, 30_000);
  });
});
