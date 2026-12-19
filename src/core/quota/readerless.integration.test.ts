import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { AccountVault } from "../pi/accountVault";
import { fixture, input, vaults } from "../pi/customApiAccountsFixture";
import { CustomApiCatalog } from "../pi/customApiModels";
import { PiAccountBackend } from "../pi/piAccountBackend";
import { customTokenConnectionsWithoutReader } from "./readerless";

/**
 * Outside issue #2067: the home's sign-ins read, which every run of task
 * writes repeats through the Claude account cards' sync, builds the
 * allowance line's list of custom connections with a token command and no
 * allowance reader (docs/quota.md, "Offering a reader") from the
 * connections' saved settings. It builds no connection view and so no model
 * catalog, whose cost grows with each saved connection and Pi sign-in.
 *
 * Real parts: the account vault, its Pi backend with the app's catalog
 * source, the custom connection owner, and each save's check with its token
 * command's shell. Stand-in: the gateway (a local server).
 */

// Integration (docs/test-cohorts.md): each save checks its model through a
// local server, and a token command starts a shell. About 0.1 s measured on a
// Mac, so the budget rule's floor (docs/test-cohorts.md, "Budgets").
vi.setConfig({ testTimeout: 5_000 });

const catalogs: AccountVault[] = [];
afterEach(async () => {
  for (const vault of catalogs.splice(0)) await vault.closeCustomCatalog();
});

it("lists only the enabled token-command connection with no reader, building no model catalog", async () => {
  const api = await fixture();
  const home = scratchDir("readerless-home-");
  // The app's backend reads its catalog through CustomApiCatalog beside
  // models.json (appPiAccountBackend); with no models.json it builds it inline.
  const vault = AccountVault.create(appPathsFor(home), {
    pi: new PiAccountBackend({ modelsPath: join(home, "models.json") }),
  });
  vaults.push(vault);
  catalogs.push(vault);
  const token = { command: "printf hub-token-0001", refreshSeconds: 300 };
  const save = async (
    label: string,
    credential: { tokenCommand?: typeof token; allowanceReader?: string },
    paused = false,
  ) => {
    const draft = vault.customPrepare({
      ...input(api.baseUrl),
      label,
      ...(credential.tokenCommand ? { key: "" } : {}),
      ...credential,
    });
    await vault.customCheck(draft.draftId ?? "", "operator-model");
    return vault.customSave(draft.draftId ?? "", paused);
  };
  const hub = await save("Company hub", { tokenCommand: token });
  await save("Metered hub", { tokenCommand: token, allowanceReader: "printf '{}'" });
  await save("Team key", {});
  await save("Paused hub", { tokenCommand: token }, true);

  const builds = vi.spyOn(CustomApiCatalog.prototype, "models");
  expect(customTokenConnectionsWithoutReader(vault)).toEqual([
    { accountId: hub.id, providerId: hub.providerId, label: "Company hub" },
  ]);
  expect(builds).not.toHaveBeenCalled();
  // A connection view reads the catalog, so the spy sees the builds the read above must not make.
  vault.customViews();
  expect(builds).toHaveBeenCalled();
});
