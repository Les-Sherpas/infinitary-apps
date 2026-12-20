/**
 * The git settings every test run holds over the person's own. A test's
 * git runs under the person's HOME, so their global settings reach every
 * seed commit a spec or helper makes; only a launched app gets a scratch
 * HOME (`hermeticEnv`, tests/e2e/launch.ts). With commit or tag signing
 * on, each seed commit calls their signing program: a password manager
 * that asks per signature asks once per seed, and one that refuses fails
 * the seed with exit 128 (#1990).
 *
 * The settings travel as git's environment config (`GIT_CONFIG_COUNT`,
 * `GIT_CONFIG_KEY_<n>`, `GIT_CONFIG_VALUE_<n>`), which git ranks above
 * every settings file and below a `-c` on the command line. They replace
 * only these keys, so a seed keeps the person's name and other settings,
 * as a run-scoped `GIT_CONFIG_GLOBAL` would not. A test that sets its own
 * `GIT_CONFIG_COUNT` replaces them for its own git.
 */
export const RUNNER_GIT_SETTINGS: Readonly<Record<string, string>> = {
  "commit.gpgsign": "false",
  "tag.gpgsign": "false",
};

/**
 * Add the run's git settings after any environment config the runner was
 * started with, keeping those. Each runner's global setup calls it before
 * any worker starts; a second call adds nothing, since Vitest calls its
 * global setup once per project.
 */
export function holdRunnerGitSettings(env: NodeJS.ProcessEnv = process.env): void {
  const parsed = Number(env.GIT_CONFIG_COUNT ?? "0");
  let count = Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  const held = new Map<string, string | undefined>();
  for (let i = 0; i < count; i++) {
    const key = env[`GIT_CONFIG_KEY_${i}`];
    if (key) held.set(key.toLowerCase(), env[`GIT_CONFIG_VALUE_${i}`]);
  }
  for (const [key, value] of Object.entries(RUNNER_GIT_SETTINGS)) {
    if (held.get(key) === value) continue;
    env[`GIT_CONFIG_KEY_${count}`] = key;
    env[`GIT_CONFIG_VALUE_${count}`] = value;
    count++;
  }
  env.GIT_CONFIG_COUNT = String(count);
}
