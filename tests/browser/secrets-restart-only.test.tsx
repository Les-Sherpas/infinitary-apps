import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRET_APPROVAL_CARD_WORDS, type SecretsView } from "../../src/shared/secrets";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// Intent: after a protected write whose outcome is unknown stopped Secrets
// until Infinitary restarts, Settings -> Secrets stopped offering Unlock or
// check again as if it could help, and names only restarting Infinitary. A
// store that is merely locked keeps its Unlock or check again.
test("Secrets stopped by an unconfirmed save names only the restart", async () => {
  await openSize();
  const home = freshHome();
  const fresh = home["inf:secrets:view"] as SecretsView;
  const said = SECRET_APPROVAL_CARD_WORDS.notKept("unconfirmed");
  const bridge = fakeBridge({
    ...home,
    "inf:secrets:shown": { shown: true },
    "inf:secrets:view": { ...fresh, availability: "unavailable", restart: true, message: said },
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }));
  await userEvent.click(page.getByRole("tab", { name: m.panelSettingsSecrets(), exact: true }));
  const notice = () => document.querySelector("[data-secrets-restart]")?.textContent ?? "";
  const unlock = () => page.getByRole("button", { name: m.settingsSecretsUnlockAgain() });

  await expect.poll(notice).toContain(m.settingsSecretsRestartToUse());
  expect(notice()).toContain(said);
  expect(notice()).not.toContain(m.settingsSecretsUnlockToUse());
  await expect.element(unlock()).not.toBeInTheDocument();

  // An Unlock pressed in an older window answers with the restart words, said once.
  const restartOnly = { ...fresh, availability: "unavailable", restart: true } as const;
  bridge.answer("inf:secrets:view", { ...restartOnly, message: m.settingsSecretsRestartToUse() });
  bridge.push("inf:secrets:changed", {});
  await expect.poll(notice).not.toContain(said);
  expect(notice()).toBe(m.settingsSecretsRestartToUse());

  bridge.answer("inf:secrets:view", { ...fresh, availability: "locked" });
  bridge.push("inf:secrets:changed", {});
  await expect.element(unlock()).toBeInTheDocument();
  expect(notice()).toBe("");
});
