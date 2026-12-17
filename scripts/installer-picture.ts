import { existsSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { runInstallerCommand } from "./installer-command.ts";

// These run as JavaScript for Automation and reach CoreGraphics through its
// Objective-C bridge, in osascript's own process. They send no Apple Event, so
// they never wait on the automation consent a virtual Mac's job agent has no
// one to answer: asking Finder for its window's bounds timed out on every
// release check for that reason. The bridge's description of CoreGraphics
// lacks CGPreflightScreenCaptureAccess, so it is bound by its C signature.
const SCREEN_ACCESS = `ObjC.import("CoreGraphics");
ObjC.bindFunction("CGPreflightScreenCaptureAccess", ["bool", []]);
String($.CGPreflightScreenCaptureAccess())`;
const FINDER_WINDOWS = `ObjC.import("CoreGraphics");
const windows = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0))) || [];
JSON.stringify(windows.filter(w => w.kCGWindowOwnerName === "Finder" && w.kCGWindowLayer === 0).map(w => w.kCGWindowNumber))`;
const WINDOW_WAIT_MS = 10_000;
// Finder first draws a placeholder where the app's icon goes on an image
// mounted at a new place, and the icon up to 0.6 s later on the virtual Mac;
// registering the app or rendering its icon beforehand did not change that.
// So the picture is kept once the window has looked the same this long,
// several times that delay, or as it looks when the limit runs out.
const SETTLED_MS = 2_000;
const PICTURE_WAIT_MS = 15_000;

function automation(script: string, env: NodeJS.ProcessEnv): string {
  return runInstallerCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], env, {
    timeout: 10_000,
  });
}

function finderWindows(env: NodeJS.ProcessEnv): number[] {
  return JSON.parse(automation(FINDER_WINDOWS, env));
}

/**
 * Saves a picture of the Finder window a mounted installer opens in, or
 * returns why this Mac cannot take one. Without screen recording access,
 * screencapture leaves other apps' windows out, so Finder is never opened.
 */
export async function captureInstallerWindow(
  mounted: string,
  picture: string,
  env: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  if (automation(SCREEN_ACCESS, env) !== "true") {
    return "This Mac's job may not record the screen, so Finder was not opened.";
  }
  const earlier = new Set(finderWindows(env));
  runInstallerCommand("/usr/bin/open", ["-a", "Finder", mounted], env);
  const windowDeadline = Date.now() + WINDOW_WAIT_MS;
  let window = finderWindows(env).find((id) => !earlier.has(id));
  while (window === undefined && Date.now() < windowDeadline) {
    await delay(500);
    window = finderWindows(env).find((id) => !earlier.has(id));
  }
  if (window === undefined) return `Finder showed no window on ${mounted} within ${WINDOW_WAIT_MS / 1000} seconds.`;
  const pictureDeadline = Date.now() + PICTURE_WAIT_MS;
  let shown: Buffer | undefined;
  let shownSince = Date.now();
  for (;;) {
    runInstallerCommand("/usr/sbin/screencapture", ["-x", "-o", "-l", String(window), picture], env);
    if (!existsSync(picture)) return "screencapture saved no picture of Finder's window.";
    const taken = readFileSync(picture);
    if (taken.length === 0) return "screencapture saved an empty picture of Finder's window.";
    if (shown === undefined || !taken.equals(shown)) {
      shown = taken;
      shownSince = Date.now();
    } else if (Date.now() - shownSince >= SETTLED_MS) return undefined;
    if (Date.now() >= pictureDeadline) return undefined;
    await delay(250);
  }
}
