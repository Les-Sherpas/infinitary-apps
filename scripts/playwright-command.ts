import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = join(resolve(fileURLToPath(new URL("..", import.meta.url))), "node_modules", ".bin");

/**
 * Playwright's own command for a run this process starts: pnpm's shim for the
 * project's Playwright, which runs in this process's group, never `pnpm exec`.
 * A pnpm that switches to the project's pinned version (`packageManager`), as
 * Homebrew's does, starts that version in a process group of its own, and the
 * load line admits a nested place, such as the e2e global setup's inside the
 * local Mac route's hold, only from the outer hold's group
 * (`src/core/placed/loadClaims.ts`).
 * PATH starts with the project's tool folder, as `pnpm exec` puts it, since the
 * run's tests and the apps they start inherit it; the shim sets the NODE_PATH
 * pnpm's folder layout needs. The shim is a POSIX shell script, and the scripts
 * that start these runs run only on Linux and macOS.
 */
export function playwrightCommand(
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): { command: string; args: string[]; env: NodeJS.ProcessEnv } {
  return {
    command: join(BIN, "playwright"),
    args: [...args],
    env: { ...env, PATH: env.PATH ? `${BIN}${delimiter}${env.PATH}` : BIN },
  };
}
