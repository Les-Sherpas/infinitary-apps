import { chmodSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { keepDisplayKey, lastWords, xauthority } from "./ownDisplay";

// The file calls a start makes, each a moment another start on the same folder can run whole:
// before call `landing` of the start under test, the other start runs, with its own calls left
// alone. `linksRefused` stands in for a file system that takes no hard links.
const overlap = vi.hoisted(() => ({
  calls: 0,
  landing: -1,
  other: null as (() => void) | null,
  linksRefused: false,
}));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const call =
    <A extends unknown[], R>(real: (...args: A) => R) =>
    (...args: A): R => {
      const other = overlap.other;
      if (other) {
        if (overlap.calls === overlap.landing) {
          overlap.other = null;
          other();
        }
        overlap.calls += 1;
      }
      return real(...args);
    };
  const linkSync = (existing: import("node:fs").PathLike, made: import("node:fs").PathLike) => {
    if (overlap.linksRefused)
      throw Object.assign(new Error("EPERM: operation not permitted, link"), { code: "EPERM" });
    fs.linkSync(existing, made);
  };
  const steps = {
    lstatSync: call(fs.lstatSync),
    readFileSync: call(fs.readFileSync),
    writeFileSync: call(fs.writeFileSync),
    linkSync: call(linkSync),
    renameSync: call(fs.renameSync),
    rmSync: call(fs.rmSync),
  } as Partial<typeof fs>;
  return { ...fs, ...steps, default: { ...fs, ...steps } };
});

/**
 * Where Xvfb was installed but would not start, the work said it needs Xvfb
 * (INF-8200); the words now give the line that says why it stopped.
 * Data: Ubuntu 24.04's Xvfb under WSLg's read-only socket folder, the end of
 * its output in INF-8501's journal, and with a library it needs gone, on a
 * hosted Ubuntu 24.04 runner.
 */
it.each([
  {
    stopped: "on a fatal error, after its log's other lines",
    output: [
      "_XSERVTransmkdir: Mode of /tmp/.X11-unix should be set to 1777",
      "_XSERVTransSocketCreateListener: failed to bind listener",
      "_XSERVTransSocketUNIXCreateListener: ...SocketCreateListener() failed",
      "_XSERVTransMakeAllCOTSServerListeners: failed to create listener for unix",
      "(EE) ",
      "Fatal server error:",
      "(EE) Failed to find a socket to listen on(EE) ",
      "",
    ].join("\n"),
    said: "Failed to find a socket to listen on",
  },
  {
    stopped: "before it ran, with no fatal error",
    output:
      "Xvfb: error while loading shared libraries: libXfont2.so.2: cannot open shared object file: No such file or directory\n",
    said: "Xvfb: error while loading shared libraries: libXfont2.so.2: cannot open shared object file: No such file or directory",
  },
  { stopped: "with nothing said", output: "", said: null },
])("the line that says why Xvfb stopped $stopped", ({ output, said }) => {
  expect(lastWords(output)).toBe(said);
});

/**
 * Intent: INF-15783 - the run and the controller the home's SSH connection starts begin on one
 * folder at once. A start that removed and re-created the display key failed on the file the other
 * had just made and stayed running with nothing on stdout or in its work log, and a fresh key at
 * each start replaced the one the other's Xvfb had loaded, so that display refused the next
 * connections.
 * Bounded check: two starts on one folder, the second running whole before each file call of the
 * first or after its last, from each folder a start can meet, on file systems with and without
 * hard links.
 */
describe("two work modes starting on one folder", () => {
  const folders = {
    "no key": (_auth: string) => {},
    "a whole key of this user's": (auth: string) =>
      writeFileSync(auth, xauthority(Buffer.alloc(16, 7)), { mode: 0o600 }),
    "a key cut short": (auth: string) =>
      writeFileSync(auth, xauthority(Buffer.alloc(16, 7)).subarray(0, 20), { mode: 0o600 }),
    "a whole key others may read": (auth: string) => {
      writeFileSync(auth, xauthority(Buffer.alloc(16, 7)));
      chmodSync(auth, 0o644);
    },
  };
  type Folder = keyof typeof folders;
  const keyHeldFrom: Folder[] = ["no key", "a whole key of this user's"];

  function overlapping(folder: Folder, linksRefused: boolean, landing: number) {
    const dir = scratchDir("inf-display-key-");
    const auth = join(dir, "display.auth");
    folders[folder](auth);
    const before = existsSync(auth) ? readFileSync(auth) : null;
    const failed: unknown[] = [];
    let firstHeld: Buffer | null = null;
    Object.assign(overlap, { calls: 0, landing, linksRefused });
    // The other start is another work mode's process, with a process number of its own.
    overlap.other = () => {
      const own = Object.getOwnPropertyDescriptor(process, "pid");
      Object.defineProperty(process, "pid", { ...own, value: process.pid + 1 });
      try {
        keepDisplayKey(auth);
      } catch (error) {
        failed.push(error);
      } finally {
        if (own) Object.defineProperty(process, "pid", own);
      }
      firstHeld = readFileSync(auth);
    };
    try {
      keepDisplayKey(auth);
    } catch (error) {
      failed.push(error);
    }
    const landed = overlap.other === null;
    overlap.other = null;
    if (!landed) {
      firstHeld = readFileSync(auth);
      keepDisplayKey(auth);
    }
    overlap.linksRefused = false;
    return { dir, auth, before, failed, firstHeld, landed };
  }

  /** Every landing of the second start, from before the first's first file call to after its last. */
  function everyLanding(folder: Folder, linksRefused: boolean) {
    const cases = [];
    for (let landing = 0; ; landing += 1) {
      const result = overlapping(folder, linksRefused, landing);
      cases.push(result);
      if (!result.landed) return cases;
    }
  }

  const every = Object.keys(folders).flatMap((folder) =>
    [false, true].map((linksRefused) => ({ folder: folder as Folder, linksRefused })),
  );

  it.each(every)(
    "both start and leave one whole key only this user may read, from $folder (links refused: $linksRefused)",
    ({ folder, linksRefused }) => {
      const cases = everyLanding(folder, linksRefused);
      expect(cases.length).toBeGreaterThan(2);
      for (const { dir, auth, failed } of cases) {
        expect(failed).toEqual([]);
        const file = readFileSync(auth);
        expect(file).toEqual(xauthority(file.subarray(-16)));
        expect(statSync(auth).mode & 0o077).toBe(0);
        expect(readdirSync(dir)).toEqual(["display.auth"]);
      }
    },
  );

  it.each(keyHeldFrom)(
    "keeps the key the first start to finish holds, from %s, on a folder that takes hard links",
    (folder) => {
      for (const { auth, before, firstHeld } of everyLanding(folder, false)) {
        expect(readFileSync(auth)).toEqual(firstHeld);
        if (folder === "a whole key of this user's") expect(readFileSync(auth)).toEqual(before);
      }
    },
  );
});
