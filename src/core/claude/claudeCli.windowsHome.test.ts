/**
 * Claude Code's native Windows install on a PC whose HOME names a folder
 * other than the profile, as Git for Windows, MSYS2 and Cygwin users often
 * set it (INF-15790's reproduction of #2133, side finding). Anthropic's
 * PowerShell and CMD installers put claude.exe in %USERPROFILE%\.local\bin,
 * which the PATH the app started with does not name, so the locator must
 * look there itself and not under %HOME%.
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";

// The locator and the installer folders read the system from here; on
// Windows they look for claude.exe and read the profile.
vi.mock("../platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../platform")>();
  return { ...actual, hostPlatform: (): NodeJS.Platform => "win32" };
});

// The test setup loads ../userBin before the mock above, so it is loaded again here.
vi.resetModules();
const { installerDirs } = await import("../userBin");
const { resetClaudeClientCache, resolveClaudeExecutable } = await import("./claudeCli");

beforeEach(() => resetClaudeClientCache());

/** A Windows profile, a HOME elsewhere, and the PATH a Start menu launch gives the app. */
function windowsProfileWithHomeElsewhere() {
  const root = scratchDir("infinitary-claude-home-");
  const profile = join(root, "Users", "sam");
  const env: NodeJS.ProcessEnv = {
    HOME: join(root, "home", "sam"),
    USERPROFILE: profile,
    APPDATA: join(profile, "AppData", "Roaming"),
    LOCALAPPDATA: join(profile, "AppData", "Local"),
    PATH: [
      join(root, "Windows", "System32"),
      join(root, "Windows"),
      join(profile, "AppData", "Local", "Microsoft", "WindowsApps"),
    ].join(delimiter),
  };
  return { env, profile };
}

describe("Claude Code's native Windows install with HOME naming another folder", () => {
  it("finds %USERPROFILE%\\.local\\bin\\claude.exe on the next read after the install", () => {
    const { env, profile } = windowsProfileWithHomeElsewhere();
    expect(resolveClaudeExecutable(env)).toBe(undefined);

    const installed = join(profile, ".local", "bin", "claude.exe");
    mkdirSync(join(profile, ".local", "bin"), { recursive: true });
    writeFileSync(installed, "MZ\n");
    chmodSync(installed, 0o755);

    expect(resolveClaudeExecutable(env)).toBe(installed);
  });

  it("puts %USERPROFILE%\\.local\\bin among the installer folders every program the app starts searches", () => {
    const { env, profile } = windowsProfileWithHomeElsewhere();
    expect(installerDirs(env)).toContain(join(profile, ".local", "bin"));
  });
});
