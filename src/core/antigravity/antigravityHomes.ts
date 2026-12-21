import { chmod, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { AGY_OWN_TOKEN_FILE_NAMES, ANTIGRAVITY_APP_DATA_DIR_NAME } from "./antigravityFolder";

/** The crewmate's own program folder, at the top of its record folder. */
const CREW_HOME_NAME = "antigravity";

/**
 * A crewmate's own folder for the program (`--gemini-dir`), beside its
 * record and shared by the task's sessions, never the person's own
 * Antigravity folder: the program loads the rules, skills, hooks and MCP
 * servers it finds there, which nothing in `agy acp` turns off, and their
 * tools and skills share its 20,000-token budget with the app's own, so a
 * person's skills could make it cut one of the app's tools. For a folder
 * account, `antigravity-cli` stays a real directory inside this folder so
 * each task keeps its own `agy` conversations (`conversations/`, `brain/`),
 * and only `antigravity-cli/antigravity-oauth-token` links to the account's
 * token file (symlink on POSIX, hard link on Windows) without copying it.
 */
export async function antigravityCrewHome(recordDir: string): Promise<string> {
  const home = join(recordDir, CREW_HOME_NAME);
  await mkdir(home, { recursive: true, mode: 0o700 });
  await chmod(home, 0o700);
  return home;
}

/** Where a crewmate's own program folder may hold the account's sign-in, by the path under its record folder. */
const CREW_SIGN_IN_NAMES = new Set(
  AGY_OWN_TOKEN_FILE_NAMES.map((name) =>
    [CREW_HOME_NAME, ANTIGRAVITY_APP_DATA_DIR_NAME, name].join("/").toLowerCase(),
  ),
);

/**
 * Whether a file of a record folder, by its `/`-separated path there, is the
 * sign-in `antigravityCrewHome`'s folder may hold: a link to the account's
 * token, or a token the program wrote there itself. Matched by name alone,
 * since a Windows hard link reads as an ordinary file, and without case,
 * since a Mac or Windows folder answers to any case.
 */
export function isCrewSignIn(recordName: string): boolean {
  return CREW_SIGN_IN_NAMES.has(recordName.toLowerCase());
}
