import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SETTING_PREFIXES } from "@shared/envSettings";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { resolveAgyExecutable } from "./antigravity/agyExecutable";
import { resetClaudeClientCache, resolveClaudeExecutable } from "./claude/claudeCli";
import { hostEnv, resetLoginPathForTests, SAVED_PATH_REREAD_MS } from "./hostEnv";
import { readWindowsSavedPath } from "./windowsSavedPath";

// On Windows a program keeps the PATH it started with, and an installer that
// saves a new folder to the person's Path reaches only programs started
// later, while closing Infinitary's window leaves it running. Here the
// person's Path, in this account's own hive, gains two folders after this
// process started: one named in a language reg.exe's console answer would
// garble, and one through a variable saved at the same time, which this
// process's own environment lacks. Claude Code and Antigravity stand-ins in
// them must be found, and a child must start a program from one by name.
// The account's Environment key is exported first and imported back
// afterwards, so the person's Path is left as it was. Only Windows has it.

const REG = "C:\\Windows\\System32\\reg.exe";
const ENVIRONMENT = "HKCU\\Environment";
const VARIABLE = "INFINITARY_SAVED_PATH_CHECK";
const CLAUDE_OVERRIDES = SETTING_PREFIXES.map((prefix) => `${prefix}CLAUDE_CLI`);

function reg(...args: string[]): void {
  execFileSync(REG, args, { stdio: "ignore" });
}

function hasValue(name: string): boolean {
  return spawnSync(REG, ["query", ENVIRONMENT, "/v", name], { stdio: "ignore" }).status === 0;
}

describe.runIf(process.platform === "win32")("Windows' saved Path, read while the app runs", () => {
  const overrides = Object.fromEntries(CLAUDE_OVERRIDES.map((name) => [name, process.env[name]]));
  let root = "";
  let exported = "";
  let named = "";
  let throughVariable = "";

  beforeAll(() => {
    root = scratchDir("infinitary-saved-path-");
    exported = join(root, "environment.reg");
    named = join(root, "Zoë 張", "bin");
    throughVariable = join(root, "through-variable");
    reg("export", ENVIRONMENT, exported, "/y");
    for (const name of CLAUDE_OVERRIDES) delete process.env[name];
    mkdirSync(named, { recursive: true });
    mkdirSync(join(throughVariable, "bin"), { recursive: true });
    writeFileSync(join(named, "claude.exe"), "MZ");
    writeFileSync(join(named, "infinitary-saved-path-probe.cmd"), "@echo found\r\n");
    writeFileSync(join(throughVariable, "bin", "agy.exe"), "MZ");
    resetLoginPathForTests();
    resetClaudeClientCache();
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterAll(() => {
    vi.useRealTimers();
    // The import puts back the values the export held and removes none.
    for (const value of ["Path", VARIABLE]) {
      if (hasValue(value)) reg("delete", ENVIRONMENT, "/v", value, "/f");
    }
    reg("import", exported);
    for (const [name, value] of Object.entries(overrides)) {
      if (value !== undefined) process.env[name] = value;
    }
    resetLoginPathForTests();
    resetClaudeClientCache();
  });

  it("finds Claude Code and Antigravity installed into folders the Path gained after the app started", () => {
    const before = hostEnv().PATH ?? "";
    expect(before.toLowerCase()).not.toContain(named.toLowerCase());
    expect(resolveClaudeExecutable()).toBe(undefined);

    reg("add", ENVIRONMENT, "/v", VARIABLE, "/t", "REG_SZ", "/d", throughVariable, "/f");
    reg(
      "add",
      ENVIRONMENT,
      "/v",
      "Path",
      "/t",
      "REG_EXPAND_SZ",
      "/d",
      `${named};%${VARIABLE}%\\bin`,
      "/f",
    );
    expect(process.env[VARIABLE]).toBe(undefined);
    expect((process.env.PATH ?? "").toLowerCase()).not.toContain(named.toLowerCase());

    const saved = (readWindowsSavedPath() ?? "").split(";");
    expect(saved).toContain(named);
    expect(saved).toContain(join(throughVariable, "bin"));

    vi.advanceTimersByTime(SAVED_PATH_REREAD_MS);
    const env = hostEnv();
    expect(resolveClaudeExecutable()).toBe(join(named, "claude.exe"));
    expect(resolveAgyExecutable(env)).toBe(join(throughVariable, "bin", "agy.exe"));
    const answer = execFileSync(
      process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe",
      ["/d", "/c", "infinitary-saved-path-probe"],
      { env, encoding: "utf8", cwd: root },
    );
    expect(answer.trim()).toBe("found");
  });
});
