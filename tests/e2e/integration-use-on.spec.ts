import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { SAMPLE_NOTES } from "../helpers/mcpStandIn";
import { scratchDir } from "../helpers/scratchDirs";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { regionShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  MCP_NOTES_ACTION,
  MCP_NOTES_NAME,
  MCP_NOTES_PROMPT_MARKER,
  MCP_NOTES_REPORT_PREFIX,
  mcpNotes,
} from "./scenarios/mcpNotes";
import { settingsSection } from "./settings";
import { pressKey, runFromSearch } from "./windowKeys";

/**
 * Use on for a connected account (INF-14501's approved plan, part 4, the
 * captain's pick "Each account gets Use on: all projects, or ones you pick";
 * docs/integrations.md, "Use on").
 *
 * - Promised result: the captain limits a connection to one project from
 *   its row's menu by keys; a crewmate in another project then calls it
 *   and is refused in words naming Use on and where it changes, though the
 *   action's rule is Always allow; a crewmate in the listed project gets the
 *   server's answer.
 * - Data: two projects made the way Add project makes them, and the Notes
 *   stand-in server (`tests/helpers/mcpStandIn.ts`) with its sample notes.
 * - Completion signal: each task's report, which carries what the app's
 *   integrations command answered.
 * - Platform prerequisites: none.
 * - Shared resources: none.
 */

const STAND_IN = join(process.cwd(), "tests", "helpers", "mcpStandIn.ts");
const LISTED = "acme-api";
const LEFT_OUT = "home-site";

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

/** The report of the task whose title is `title`, once it has one. */
const outcome = (page: Page, title: string): Promise<string> =>
  page.evaluate(async (wanted) => {
    const row = (await window.infinitary.tasks.board()).tasks.find((task) => task.title === wanted);
    return row ? ((await window.infinitary.tasks.detail(row.id))?.outcome ?? "") : "";
  }, title);

async function commission(page: Page, title: string): Promise<string> {
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
  await input.press("Enter");
  await expect
    .poll(() => outcome(page, title), { timeout: 90_000 })
    .toContain(MCP_NOTES_REPORT_PREFIX);
  return outcome(page, title);
}

test("a connection limited to one project refuses another project's crewmate, naming Use on, whatever its rule allows", async () => {
  test.setTimeout(300_000);
  const notes = join(scratchDir("infinitary-use-on-notes-"), "notes.json");
  writeFileSync(notes, JSON.stringify({ notes: SAMPLE_NOTES }));
  // The program and its arguments as a person writes them, quoted where a folder has a space.
  const runs = `'${process.execPath}' '${STAND_IN}' stdio modern '${notes}'`;
  launched = await launchApp({
    userDataDir: scratchDir("infinitary-use-on-"),
    withMockProvider: true,
    scenarios: [mcpNotes],
  });
  const { app, page } = launched;
  const projects = await page.evaluate(
    async ({ listed, leftOut, runs, name, action }) => {
      await window.infinitary.repos.setup({ kind: "init", name: listed });
      await window.infinitary.repos.setup({ kind: "init", name: leftOut });
      const added = await window.infinitary.integrations.addMcp({ name, runs });
      // Always allow: Use on must refuse even where the rule lets the call run.
      // A local command's grant names the command it was shown, as Settings sends it.
      const revision = added.view.integrations.find((row) => row.id === added.id)?.runsRevision;
      await window.infinitary.integrations.rule(added.id, action, true, revision);
      return (await window.infinitary.projects.list()).map(({ id, name }) => ({ id, name }));
    },
    {
      listed: LISTED,
      leftOut: LEFT_OUT,
      runs,
      name: MCP_NOTES_NAME,
      action: MCP_NOTES_ACTION,
    },
  );
  const listed = projects.find((project) => project.name === LISTED);
  const leftOut = projects.find((project) => project.name === LEFT_OUT);
  if (!listed || !leftOut) throw new Error("A project is missing.");
  const evidenceDir = process.env.INFINITARY_TASK_EVIDENCE_DIR;

  await test.step("the captain limits Notes to acme-api from its row's menu by keys", async () => {
    if (evidenceDir) await resizeWindow(app, page, { width: 1280, height: 860 });
    await runFromSearch(app, page, "settings.integrations");
    const tab = settingsSection(page, "integrations");
    const row = tab.locator('[data-integration-row="mcp-notes"]');
    await expect(row).toBeVisible();
    await expect(row.locator("[data-use-on-tag]")).toHaveCount(0);
    const label = m.settingsIntegrationsActionsLabel({ name: MCP_NOTES_NAME });
    await pressKey(row.getByRole("button", { name: label }), "Enter");
    const item = page
      .getByRole("menu", { name: label })
      .getByRole("menuitem", { name: m.settingsSubscriptionsMenuUseOn() });
    await expect(item).toContainText(m.settingsSubscriptionsUseOnAll());
    await pressKey(item, "Enter");
    const picker = tab.locator(`[data-use-on="${MCP_NOTES_NAME}"]`);
    const all = picker.getByRole("radio", { name: m.projectsPickerAll() });
    await expect(all).toBeChecked();
    await pressKey(all, "ArrowRight");
    await expect(picker.getByRole("radio", { name: m.projectsPickerSelected() })).toBeChecked();
    const box = picker.locator(`[data-projects-picker-project="${listed.id}"] input`);
    await pressKey(box, "Space");
    await expect(box).toBeChecked();
    await pressKey(
      picker.getByRole("button", { name: m.projectsPickerSave(), exact: true }),
      "Enter",
    );
    await expect(picker).toHaveCount(0);
    await expect(row.locator("[data-use-on-tag]")).toBeVisible();
    expect(
      (await page.evaluate(() => window.infinitary.integrations.list())).integrations.find(
        (entry) => entry.name === MCP_NOTES_NAME,
      )?.useOn,
    ).toEqual([listed.id]);
    if (evidenceDir)
      await regionShot(row.locator("xpath=.."), join(evidenceDir, "use-on-row-after.png"));
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-screen-label]")).not.toHaveAttribute(
      "data-screen-label",
      "Settings",
    );
  });

  await test.step("a crewmate in home-site is refused in words naming Use on", async () => {
    const report = await commission(page, `${MCP_NOTES_PROMPT_MARKER} in ${LEFT_OUT}`);
    console.info(`[use-on refused report]\n${report}`);
    expect(report).toContain(
      "Not run: Notes's Use on leaves out this task's project, so no rule or approval lets this task reach it. The captain changes Use on in Settings → Integrations.",
    );
    for (const note of SAMPLE_NOTES) expect(report).not.toContain(note);
  });

  await test.step("a crewmate in acme-api gets the server's answer", async () => {
    const report = await commission(page, `${MCP_NOTES_PROMPT_MARKER} in ${LISTED}`);
    for (const [index, note] of SAMPLE_NOTES.entries())
      expect(report).toContain(`${index + 1}. ${note}`);
  });
});
