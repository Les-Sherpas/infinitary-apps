import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import {
  type GitHubStub,
  STUB_LOGIN,
  STUB_USER_ID,
  seedShortLivedGitHubSignIn,
  startGitHubStub,
  stubRefreshToken,
} from "./githubStub";
import type { LaunchedApp } from "./launch";
import { launchSecrets } from "./secretsHarness";
import { settingsSection } from "./settings";
import { runFromSearch } from "./windowKeys";

/**
 * A code-host sign-in leaves its plain-text file (docs/forge.md, "Where a
 * sign-in is kept"): a short-lived GitHub sign-in an earlier version kept in
 * `forges/github.com/sign-in.json` moves into Secrets at launch.
 *
 * - Promised result: the file loses its token and refresh token and names
 *   one hidden Secrets entry; the app renews once right after, so GitHub no
 *   longer accepts the token that sat in the file; the Integrations row
 *   reads ok on the renewed token held in memory; Settings → Secrets lists
 *   "GitHub sign-in: octo" with Manage in Integrations; signing out forgets
 *   the entry; no token is left anywhere under `forges/`.
 * - Data: the GitHub stand-in issued the sign-in before launch, eight-hour
 *   access token and refresh token that works once, as GitHub does.
 * - Completion signal: the rewritten file, then the stand-in's refresh, then
 *   the row's state, then the Secrets row, then its absence after sign-out.
 * - Platform prerequisites: the hermetic launcher with disposable Secrets
 *   (`tests/e2e/secretsHarness.ts`).
 * - Shared resources: none; its own userData, HOME and stand-in GitHub.
 */

let launched: LaunchedApp | undefined;
let github: GitHubStub | undefined;
test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await github?.close();
  github = undefined;
});

/** Every byte the app keeps under its sign-ins' folder. */
function forgesText(userDataDir: string): string {
  const all = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? all(path) : [path];
    });
  return all(join(userDataDir, "forges"))
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
}

test("an earlier version's GitHub sign-in moves into Secrets, renews once, and sign-out forgets it", async () => {
  const userDataDir = scratchDir("infinitary-forge-sign-in-secrets-");
  const stub = await startGitHubStub();
  github = stub;
  const issued = stub.issuedBefore("gho_e2e_from_an_earlier_version");
  seedShortLivedGitHubSignIn(userDataDir, issued);
  launched = await launchSecrets({ userDataDir, env: stub.env });
  const { app, page } = launched;
  const file = join(userDataDir, "forges", "github.com", "sign-in.json");
  const stored = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

  await test.step("the file loses its tokens and the app renews once", async () => {
    await expect.poll(() => typeof stored().secret, { timeout: 30_000 }).toBe("string");
    expect(stored()).not.toHaveProperty("token");
    expect(stored()).not.toHaveProperty("refreshToken");
    expect(stored()).toMatchObject({ login: STUB_LOGIN, renews: true });
    await expect.poll(() => stub.refreshes()).toEqual([issued.refreshToken]);
    // The health read on the renewed token names the account by GitHub's permanent number.
    await expect.poll(() => stored().user, { timeout: 30_000 }).toBe(String(STUB_USER_ID));
    expect(issued.refreshToken).toBe(stubRefreshToken(1));
    // GitHub retired the access token the file held when the app renewed.
    const old = await fetch(`${stub.url}/user`, {
      headers: { authorization: `Bearer ${issued.token}` },
    });
    expect(old.status).toBe(401);
    expect(forgesText(userDataDir)).not.toMatch(/gh[opr]_/);
  });

  await test.step("the row reads ok on the renewed token, which only memory holds", async () => {
    await runFromSearch(app, page, "settings.integrations");
    await expect(
      settingsSection(page, "integrations").locator('[data-forge-row="github.com"]'),
    ).toHaveAttribute("data-forge-state", "ok", { timeout: 30_000 });
  });

  const label = m.integrationsForgeSignInKeyLabel({ name: "GitHub", account: STUB_LOGIN });
  await test.step("Secrets lists the sign-in as kept, managed in Integrations", async () => {
    await runFromSearch(app, page, "settings.secrets");
    const section = settingsSection(page, "secrets");
    const row = section.getByRole("listitem").filter({ hasText: label });
    await expect(row).toHaveCount(1);
    await row.locator("summary").click();
    await expect(row.locator("[data-secrets-kept]")).toContainText(m.settingsSecretsKeptSignIn());
    await expect(
      row.getByRole("button", { name: m.settingsSecretsManageInIntegrations(), exact: true }),
    ).toBeVisible();
  });

  await test.step("signing out forgets the entry", async () => {
    await page.evaluate(() => window.infinitary.forges.signOut("github.com"));
    const section = settingsSection(page, "secrets");
    await expect(section.getByRole("listitem").filter({ hasText: label })).toHaveCount(0);
    expect(forgesText(userDataDir)).not.toMatch(/gh[opr]_/);
  });
});
