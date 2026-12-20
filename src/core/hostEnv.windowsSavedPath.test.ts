import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { SETTING_PREFIXES } from "@shared/envSettings";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { installerDirs } from "./userBin";
import { pathInEnvironment } from "./windowsSavedPath";

/**
 * On Windows a program keeps the PATH it started with, and an installer that
 * saves a new folder to the person's or the machine's Path (WinGet, Scoop,
 * Chocolatey, the Path editor) reaches only programs started later, while
 * closing Infinitary's window leaves it running. Every case here runs as
 * Windows, with Windows' saved Path stood in for: the Claude locator picks
 * claude.exe as it loads, and hostPath merges what the case saves.
 */
vi.mock("./platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./platform")>();
  return { ...actual, hostPlatform: () => "win32" as const };
});
const saved = vi.hoisted(() => ({ path: undefined as string | undefined, reads: 0 }));
vi.mock("./windowsSavedPath", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./windowsSavedPath")>();
  return {
    ...actual,
    readWindowsSavedPath: () => {
      saved.reads += 1;
      return saved.path;
    },
  };
});

// The test setup already loaded hostEnv with this system's own platform, so
// the modules under test are loaded again once the mocks above are in place.
let host: typeof import("./hostEnv");
let claude: typeof import("./claude/claudeCli");
beforeAll(async () => {
  vi.resetModules();
  host = await import("./hostEnv");
  claude = await import("./claude/claudeCli");
});

const CLAUDE_OVERRIDES = SETTING_PREFIXES.map((prefix) => `${prefix}CLAUDE_CLI`);
const started = Object.fromEntries(
  ["PATH", "HOME", ...CLAUDE_OVERRIDES].map((name) => [name, process.env[name]]),
);

/**
 * A Windows profile whose app started with only Windows' own folders on its
 * PATH. Windows keeps the saved Path `;`-separated, while a child's path is
 * joined with this system's separator, as `hostPath` joins it.
 */
function windowsProfile() {
  const root = scratchDir("infinitary-saved-path-");
  const system = [join(root, "Windows", "System32"), join(root, "Windows")];
  process.env.HOME = join(root, "Users", "sam");
  process.env.PATH = system.join(delimiter);
  saved.path = system.join(";");
  return { root, system };
}

function program(path: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "MZ");
  chmodSync(path, 0o755);
  return path;
}

function childPath(): string[] {
  return (host.hostEnv().PATH ?? "").split(delimiter);
}

beforeEach(() => {
  host.resetLoginPathForTests();
  claude.resetClaudeClientCache();
  for (const name of CLAUDE_OVERRIDES) delete process.env[name];
  saved.reads = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  host.resetLoginPathForTests();
  claude.resetClaudeClientCache();
  for (const [name, value] of Object.entries(started)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("hostPath on Windows: the saved Path, read again while the app runs", () => {
  it("puts a folder saved after the app started on a child's path once the last reading is a wait old", () => {
    const { root, system } = windowsProfile();
    expect(childPath().slice(0, 2)).toEqual(system);

    const shims = join(root, "Users", "sam", "scoop", "shims");
    saved.path = [...system, shims].join(";");
    expect(childPath()).not.toContain(shims);
    vi.advanceTimersByTime(host.SAVED_PATH_REREAD_MS);
    expect(childPath()).toContain(shims);
    expect(saved.reads).toBe(2);
  });

  it("keeps what the launcher added first, then the saved order, and lists a folder written in another case once", () => {
    const { root, system } = windowsProfile();
    const [system32 = "", windows = ""] = system;
    const standIn = join(root, "stand-in");
    process.env.PATH = [standIn, ...system].join(delimiter);
    const choco = join(root, "ProgramData", "chocolatey", "bin");
    saved.path = [choco, system32.toUpperCase(), `${windows}\\`].join(";");

    expect(childPath()).toEqual([
      standIn,
      choco,
      system32.toUpperCase(),
      `${windows}\\`,
      ...installerDirs(process.env),
    ]);
  });

  it("keeps the PATH the app started with when Windows refuses the reading", () => {
    const { system } = windowsProfile();
    saved.path = undefined;
    expect(childPath().slice(0, 2)).toEqual(system);
  });

  it("reads nothing when a settings file named the folders, which stay the whole answer", () => {
    const { root, system } = windowsProfile();
    const tools = join(root, "tools");
    saved.path = [join(root, "Users", "sam", "scoop", "shims"), ...system].join(";");
    host.configureSettingsPath([tools]);
    expect(childPath()).toEqual([tools, ...system]);
    expect(saved.reads).toBe(0);
  });

  it("lets the Claude locator find Claude Code installed into a folder only the saved Path names", () => {
    const { root, system } = windowsProfile();
    expect(claude.resolveClaudeExecutable()).toBe(undefined);

    const shims = join(root, "Users", "sam", "scoop", "shims");
    const installed = program(join(shims, "claude.exe"));
    saved.path = [...system, shims].join(";");
    vi.advanceTimersByTime(host.SAVED_PATH_REREAD_MS);
    expect(claude.resolveClaudeExecutable()).toBe(installed);
  });
});

describe("pathInEnvironment (the Path among an environment block's strings)", () => {
  it("matches the name in any case and skips a block's drive entries", () => {
    expect(
      pathInEnvironment([
        "=C:=C:\\Users\\sam",
        "ComSpec=C:\\Windows\\system32\\cmd.exe",
        "Path=C:\\a;C:\\b",
      ]),
    ).toBe("C:\\a;C:\\b");
    expect(pathInEnvironment(["PATH=C:\\a"])).toBe("C:\\a");
    expect(pathInEnvironment(["PATHEXT=.COM;.EXE", "TEMP=C:\\t"])).toBe(undefined);
  });

  it.skipIf(process.platform === "win32")(
    "answers nothing, and throws nothing, on a system without Windows' functions",
    async () => {
      const actual =
        await vi.importActual<typeof import("./windowsSavedPath")>("./windowsSavedPath");
      expect(actual.readWindowsSavedPath()).toBe(undefined);
    },
  );
});
