import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  endSession,
  installed,
  installsHere,
  runsOnLinux,
  scratchSession,
  sessionBus,
  sessionProcesses,
} from "../../../tests/helpers/linuxSession";
import { KEYRING_READ_LIMIT_MS } from "./linuxPasswordStore";

/**
 * Chromium's password store chosen on a REAL Linux Secret Service (a probe,
 * docs/test-cohorts.md).
 *
 * Intent: #1954 - on a Linux computer with no display, a locked GNOME Keyring
 * held the task browser's kept profile forever, since Chromium asked it for a
 * prompt that never completed. Before Chromium starts, the app reads the
 * default keyring with no prompt and a short limit, and starts Chromium with
 * its basic store where the keyring is locked or does not answer. Each test
 * starts its own session bus and gnome-keyring under a scratch HOME and runs
 * the app's choice in a Node child on that bus, as the app runs it before it
 * is ready. Nothing reaches the person's own session. On a throwaway
 * GitHub-hosted runner it installs gnome-keyring itself first.
 */
const MODULE = join(import.meta.dirname, "linuxPasswordStore.ts");
const KEYRING_PASSWORD = "infinitary-scratch-keyring";

const PACKAGES = ["gnome-keyring", "dbus-daemon", "libglib2.0-bin"];
const daemons = () => installed("gnome-keyring-daemon") && installed("dbus-daemon");
const runs = runsOnLinux(daemons);

/** The app's choice, made once on the bus the child's environment names. */
const CHILD = `
const { choosePasswordStore, readDefaultKeyring } = await import(process.argv[2]);
const switches = [];
const started = performance.now();
const reading = choosePasswordStore({
  platform: process.platform,
  env: process.env,
  commandLine: {
    hasSwitch: () => false,
    appendSwitch: (name, value) => switches.push(name + "=" + value),
  },
  read: () => readDefaultKeyring(process.env.DBUS_SESSION_BUS_ADDRESS),
});
process.stdout.write(JSON.stringify({ reading, switches, ms: performance.now() - started }));
`;

type Choice = { reading: string; switches: string[]; ms: number };

let sessionHome = "";

afterEach(async () => {
  if (!sessionHome) return;
  const home = sessionHome;
  sessionHome = "";
  // A stopped keyring cannot take the session's end until it runs again.
  for (const pid of keepers(home)) process.kill(pid, "SIGCONT");
  await endSession(home);
});

/**
 * A scratch session with its own bus: with `unlocked`, gnome-keyring on it
 * with a login keyring made and unlocked by an invented password; with
 * `empty`, gnome-keyring with no keyring at all; with `none`, no bus.
 */
async function session(keyring: "unlocked" | "empty" | "none") {
  const { root, home, env } = scratchSession("password-store-");
  sessionHome = home;
  if (keyring !== "none") {
    await sessionBus(env);
    const daemon = spawn(
      "gnome-keyring-daemon",
      [keyring === "unlocked" ? "--unlock" : "--daemonize", "--components=secrets"],
      { env, stdio: ["pipe", "ignore", "inherit"] },
    );
    daemon.stdin.end(keyring === "unlocked" ? KEYRING_PASSWORD : "");
    expect(await new Promise((resolve) => daemon.once("exit", resolve))).toBe(0);
  }
  const script = join(root, "choice-child.mjs");
  writeFileSync(script, CHILD);
  const choose = () =>
    JSON.parse(
      execFileSync(process.execPath, [script, pathToFileURL(MODULE).href], {
        env,
        encoding: "utf8",
      }),
    ) as Choice;
  return { home, env, choose };
}

/** The session's gnome-keyring processes. */
function keepers(home: string): number[] {
  return sessionProcesses(home).filter(
    (pid) =>
      readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[0]?.split("/").at(-1) ===
      "gnome-keyring-daemon",
  );
}

/**
 * The default keyring as the Secret Service itself reports it over gdbus,
 * independent of the app's binding, and its lock.
 */
function secretService(env: NodeJS.ProcessEnv) {
  const dbus = (path: string, method: string, ...args: string[]) =>
    execFileSync(
      "gdbus",
      [
        "call",
        "--session",
        "--dest",
        "org.freedesktop.secrets",
        "--object-path",
        path,
        "--method",
        method,
        ...args,
      ],
      { env, encoding: "utf8" },
    ).trim();
  const alias = dbus(
    "/org/freedesktop/secrets",
    "org.freedesktop.Secret.Service.ReadAlias",
    "default",
  );
  const collection = alias.match(/'([^']+)'/)?.[1];
  if (!collection || collection === "/") throw new Error("The fixture has no default collection.");
  return {
    locked: () =>
      dbus(
        collection,
        "org.freedesktop.DBus.Properties.Get",
        "org.freedesktop.Secret.Collection",
        "Locked",
      ),
    lock: () =>
      dbus("/org/freedesktop/secrets", "org.freedesktop.Secret.Service.Lock", `['${collection}']`),
  };
}

describe.skipIf(!runs)("Chromium's password store on a Linux Secret Service", () => {
  installsHere(PACKAGES, daemons);

  it("leaves Chromium on the keyring while the login keyring is unlocked", async () => {
    const { choose } = await session("unlocked");
    expect(choose()).toMatchObject({ reading: "unlocked", switches: [] });
  });

  it("starts Chromium with its basic store while the login keyring is locked, and leaves it locked", async () => {
    const { env, choose } = await session("unlocked");
    const keyring = secretService(env);
    keyring.lock();
    expect(keyring.locked()).toBe("(<true>,)");
    expect(choose()).toMatchObject({ reading: "locked", switches: ["password-store=basic"] });
    expect(keyring.locked()).toBe("(<true>,)");
  });

  it("starts Chromium with its basic store, within the read's limit, when the keyring does not answer", async () => {
    const { home, choose } = await session("unlocked");
    const stopped = keepers(home);
    expect(stopped.length).toBeGreaterThan(0);
    for (const pid of stopped) process.kill(pid, "SIGSTOP");
    const choice = choose();
    expect(choice).toMatchObject({ reading: "unanswered", switches: ["password-store=basic"] });
    expect(choice.ms).toBeLessThan(KEYRING_READ_LIMIT_MS + 1_000);
  });

  it("starts Chromium with its basic store where the store has no keyring yet, as a server's first start leaves it", async () => {
    const { choose } = await session("empty");
    expect(choose()).toMatchObject({ reading: "no-keyring", switches: ["password-store=basic"] });
  });

  it("leaves Chromium's own choice where the session has no bus", async () => {
    const { env, choose } = await session("none");
    env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${join(env.XDG_RUNTIME_DIR as string, "no-bus")}`;
    expect(choose()).toMatchObject({ reading: "no-store", switches: [] });
  });
});
