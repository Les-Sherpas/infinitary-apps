import { test } from "@playwright/test";
import { serveDiscord } from "../helpers/discordStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import { launchSecrets } from "./secretsHarness";
import { settingsSection } from "./settings";
import { runFromSearch } from "./windowKeys";

const OUT = process.env.PICTURES_OUT ?? "/tmp";

test("pictures", async () => {
  const discord = await serveDiscord({ inServer: false });
  const launched = await launchSecrets({
    userDataDir: scratchDir("infinitary-pics-"),
    withMockProvider: true,
    env: { INFINITARY_DISCORD_URL: discord.url },
  });
  try {
    const { app, page } = launched;
    await app.evaluate(({ shell }) => {
      shell.openExternal = async () => {};
    });
    await resizeWindow(app, page, { width: 1280, height: 860 });
    await runFromSearch(app, page, "settings.integrations");
    const tab = settingsSection(page, "integrations");
    const chips = tab.locator('[data-integration-add="mcp"]').locator("xpath=..");
    await chips.waitFor();
    await regionShot(chips, `${OUT}/after-chips.png`);
    await tab.locator("[data-integration-discord]").click();
    const setup = tab.locator("[data-integration-discord-setup]");
    await setup.waitFor();
    await regionShot(setup, `${OUT}/after-setup.png`);
    if (process.env.PICTURES_HERO)
      await heroShot(app, page, { region: setup, anchors: [chips], name: "discord-integration" });
    await setup.locator("[data-integration-discord-token]").fill(discord.token);
    await setup.locator("[data-integration-discord-token]").press("Enter");
    await setup.locator("[data-integration-discord-invite]").waitFor();
    await regionShot(setup, `${OUT}/after-connected.png`);
    discord.inServer(true);
    discord.messageContent(false);
    await setup.locator("[data-integration-discord-check]").click();
    await setup.locator("[data-integration-discord-content-off]").waitFor();
    await regionShot(setup, `${OUT}/after-checked.png`);
    await setup.locator("[data-integration-discord-done]").click();
    const detail = tab.locator('[data-integration-discord-row="discord"]');
    await detail.waitFor();
    await detail.scrollIntoViewIfNeeded();
    await regionShot(tab.locator('[data-integration-row="discord"]'), `${OUT}/after-row.png`);
    await regionShot(detail, `${OUT}/after-row-detail.png`);
  } finally {
    await launched.close();
    await discord.close();
  }
});
