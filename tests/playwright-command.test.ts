import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { expect, it } from "vitest";
import { playwrightCommand } from "../scripts/playwright-command.ts";
import { scratchDir } from "./helpers/scratchDirs";

const groupOf = (pid: number) =>
  execFileSync("ps", ["-o", "pgid=", "-p", `${pid}`], { encoding: "utf8" }).trim();

// The bug this guards: on a Mac whose pnpm switches to the project's pinned
// version, the local Mac journey route ran no test. `pnpm exec playwright` ran
// Playwright in a process group of its own, and the load line refused the e2e
// global setup's place inside the route's hold, which it admits only from the
// hold's group.
it("starts Playwright in its caller's process group, even where pnpm starts its programs in a group of their own", () => {
  const dir = scratchDir("infinitary-playwright-group-");
  // Homebrew's pnpm 12 starts the project's pinned pnpm 11 this way.
  writeFileSync(
    join(dir, "pnpm"),
    `#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const [, program, ...args] = process.argv.slice(2);
const run = spawnSync(require("node:path").join("node_modules", ".bin", program), args, { stdio: "inherit", detached: true });
process.exit(run.status ?? 1);
`,
  );
  chmodSync(join(dir, "pnpm"), 0o755);
  const config = join(dir, "group.config.mjs");
  writeFileSync(
    config,
    `import { execFileSync } from "node:child_process";
console.log("runner group " + execFileSync("ps", ["-o", "pgid=", "-p", String(process.pid)], { encoding: "utf8" }).trim());
export default {};
`,
  );
  const playwright = playwrightCommand(
    ["test", "--list", "--pass-with-no-tests", "--config", config],
    {
      ...process.env,
      PATH: `${dir}${delimiter}${process.env.PATH}`,
    },
  );
  const run = spawnSync(playwright.command, playwright.args, {
    env: playwright.env,
    encoding: "utf8",
  });
  expect(run.stdout).toContain(`runner group ${groupOf(process.pid)}\n`);
  expect(run.status).toBe(0);
});
