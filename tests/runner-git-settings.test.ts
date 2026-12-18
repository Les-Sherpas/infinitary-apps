import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { holdRunnerGitSettings } from "./helpers/runnerGitSettings";
import { scratchDir } from "./helpers/scratchDirs";
import { signingOnHome } from "./helpers/signingOnHome";

// Intent #1990: a test's seed commits and tags ignore the person's global
// git signing. Their HOME is the person's, so this worker's git, which
// inherits the run's environment from tests/helpers/vitestGlobalSetup.ts,
// must commit and tag under a HOME that signs everything, and never call its
// signing program. tests/e2e/runner-git-signing.spec.ts holds the same for
// a journey's worker.

function git(env: NodeJS.ProcessEnv, ...args: string[]) {
  return spawnSync("git", args, { env, encoding: "utf8" });
}

describe("a unit test's git under a person's global signing", () => {
  it("commits and tags a seed repository without signing", () => {
    const home = signingOnHome();
    const env = home.env();
    const repo = join(scratchDir("infinitary-signing-seed-"), "repo");
    expect(git(env, "init", "--quiet", "--initial-branch=main", repo).status).toBe(0);

    const commit = git(env, "-C", repo, "commit", "--allow-empty", "-m", "init");
    expect(commit.stderr).toBe("");
    expect(commit.status).toBe(0);
    expect(git(env, "-C", repo, "cat-file", "commit", "HEAD").stdout).not.toContain("gpgsig");
    expect(git(env, "-C", repo, "log", "-1", "--format=%an").stdout.trim()).toBe("Signing person");

    expect(git(env, "-C", repo, "tag", "-a", "v1", "-m", "v1").status).toBe(0);
    expect(git(env, "-C", repo, "cat-file", "tag", "v1").stdout).not.toContain("SIGNATURE");
    // With tag.gpgsign on, a bare tag would turn into a signed annotated one.
    expect(git(env, "-C", repo, "tag", "light").status).toBe(0);
    expect(git(env, "-C", repo, "cat-file", "-t", "light").stdout.trim()).toBe("commit");

    expect(home.signerCalls()).toEqual([]);
  });

  it("is the run's settings that keep it so: without them the same seed asks the signer and fails", () => {
    const home = signingOnHome();
    const env = home.env();
    delete env.GIT_CONFIG_COUNT;
    const repo = join(scratchDir("infinitary-signing-seed-"), "repo");
    expect(git(env, "init", "--quiet", "--initial-branch=main", repo).status).toBe(0);

    const commit = git(env, "-C", repo, "commit", "--allow-empty", "-m", "init");
    expect(commit.status).toBe(128);
    expect(commit.stderr).toContain("stand-in signer refused to sign");
    expect(home.signerCalls()).toHaveLength(1);
  });
});

describe("holdRunnerGitSettings", () => {
  it("adds its settings after the environment config the runner was started with", () => {
    const env: NodeJS.ProcessEnv = {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "protocol.file.allow",
      GIT_CONFIG_VALUE_0: "always",
    };
    holdRunnerGitSettings(env);
    holdRunnerGitSettings(env);
    expect(env).toEqual({
      GIT_CONFIG_COUNT: "3",
      GIT_CONFIG_KEY_0: "protocol.file.allow",
      GIT_CONFIG_VALUE_0: "always",
      GIT_CONFIG_KEY_1: "commit.gpgsign",
      GIT_CONFIG_VALUE_1: "false",
      GIT_CONFIG_KEY_2: "tag.gpgsign",
      GIT_CONFIG_VALUE_2: "false",
    });
  });

  it("puts its settings after a runner's own signing setting, so they win", () => {
    const home = signingOnHome();
    const env = home.env({
      PATH: process.env.PATH,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "commit.gpgSign",
      GIT_CONFIG_VALUE_0: "true",
    });
    holdRunnerGitSettings(env);
    const repo = join(scratchDir("infinitary-signing-seed-"), "repo");
    expect(git(env, "init", "--quiet", "--initial-branch=main", repo).status).toBe(0);
    expect(git(env, "-C", repo, "commit", "--allow-empty", "-m", "init").status).toBe(0);
    expect(home.signerCalls()).toEqual([]);
  });
});
