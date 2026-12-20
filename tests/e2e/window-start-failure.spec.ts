import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import electronPath from "electron";
import { RUN_WORDS } from "../../src/main/runCommand";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import { trackChildTree } from "../helpers/stopChildTree";
import { builtAppDir, hermeticEnv } from "./launch";

const started: (() => Promise<void>)[] = [];

test.afterEach(async () => {
  await Promise.all(started.splice(0).map((stop) => stop()));
});

/**
 * The built app with the app's own code missing, as an install a disk or an antivirus cut short
 * leaves it: every file of the built app but `out/main/app.js`, which the main entry loads before
 * the app is ready (src/main/index.ts). The main entry is a copy, since a link would load the app's
 * code from beside the file it links to; everything else links to the built app.
 */
function appWithoutItsCode(): { dir: string; missing: string } {
  const built = builtAppDir();
  const dir = scratchDir("infinitary-window-start-app-");
  const linkAllBut = (from: string, to: string, kept: string) => {
    for (const name of readdirSync(from))
      if (name !== kept) symlinkSync(join(from, name), join(to, name));
  };
  linkAllBut(built, dir, "out");
  mkdirSync(join(dir, "out"));
  linkAllBut(join(built, "out"), join(dir, "out"), "main");
  const main = join(dir, "out", "main");
  mkdirSync(main);
  for (const name of readdirSync(join(built, "out", "main"))) {
    if (name === "index.js") copyFileSync(join(built, "out", "main", name), join(main, name));
    // e2e-fixture: mutation -- the app's own code is the one file left out.
    else if (name !== "app.js") symlinkSync(join(built, "out", "main", name), join(main, name));
  }
  return { dir, missing: join(main, "app.js") };
}

/**
 * INF-15924: a window start that throws before the app is ready says why and ends with exit code
 * 1, rather than staying up with no window, which past the folder's lock would take every later
 * launch. Data: the built app started as its window on an isolated folder, as a person's click
 * starts it, with the app's own code missing (`appWithoutItsCode`); on Linux the journeys' own X
 * screen is its desktop. An isolated folder keeps the window hidden, so it says why on its error
 * output alone, with no box to close. Completion: the process exits.
 */
test("a window start whose app code cannot load says why and ends with exit code 1", async () => {
  const app = appWithoutItsCode();
  const cwd = scratchDir("infinitary-window-start-cwd-");
  const env = hermeticEnv({
    userDataDir: scratchDir("infinitary-window-start-data-"),
    homeDir: scratchDir("infinitary-window-start-home-"),
    loopbackPort: String(await claimedPort()),
  });
  const child = spawn(electronPath as unknown as string, [app.dir], { env, cwd });
  started.push(trackChildTree(child, cwd));
  let error = "";
  child.stderr.on("data", (chunk) => {
    error += String(chunk);
  });
  const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
  expect(code, error).toBe(1);
  const lead = RUN_WORDS.couldNotStart("").join("\n");
  const said = error.split("\n").filter((line) => line.startsWith(lead));
  expect(said, error).toEqual([expect.stringContaining(app.missing)]);
});
