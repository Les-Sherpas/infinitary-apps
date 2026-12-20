import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { signingOnHome } from "../helpers/signingOnHome";

// Intent #1990: a journey's seed commit, made in its worker as
// tasks-working-count.spec.ts makes one, ignores the person's global git
// signing. The worker keeps the person's HOME and inherits the run's
// environment from tests/e2e/globalSetup.ts. The unit runner's own case is
// tests/runner-git-settings.test.ts.
test("a journey's seed commit and tag ignore the person's global signing", () => {
  const home = signingOnHome();
  const env = home.env();
  const repo = join(scratchDir("infinitary-signing-journey-"), "project");
  const git = (...args: string[]) => execFileSync("git", args, { env, stdio: "pipe" });
  git("init", "--initial-branch=main", repo);
  const commit = spawnSync("git", ["-C", repo, "commit", "--allow-empty", "-m", "init"], {
    env,
    encoding: "utf8",
  });
  expect(commit.stderr).toBe("");
  expect(commit.status).toBe(0);
  git("-C", repo, "tag", "-a", "v1", "-m", "v1");
  expect(git("-C", repo, "cat-file", "-t", "v1").toString().trim()).toBe("tag");
  expect(home.signerCalls()).toEqual([]);
});
