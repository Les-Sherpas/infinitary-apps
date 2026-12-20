import { expect, test } from "@playwright/test";
import { reportSummary } from "@shared/feed";
import { isBridgedAppTool } from "../../src/core/axi/appToolRegistry";
import { SEAT_COMMAND_TOOL_NAME } from "../../src/core/axi/seatCommands";
import { FIRSTMATE_PERSONA } from "../../src/core/pi/piResources";
import { type LaunchedApp, launchApp } from "./launch";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { isTaskRequest, requestToolNames, servedInstructions } from "./providerRequest";
import { reportLine } from "./rails";
import { PI_COMMAND_SUMMARY, PI_COMMANDS_MARKER, piCrewCommands } from "./scenarios/piCrewCommands";

/**
 * INF-15109's answer `release`: a release build serves Pi crewmates the app's tools as commands,
 * and INF-9709's seat answer `first-mate-stays` keeps the Pi first mate on its tools there. The
 * app runs at the repository's own version, which is no alpha, and reads the shipped switch
 * (docs/axi-commands.md, "The switch"). The crewmate's report crosses Pi's own shell and the task
 * command channel to land on its task.
 */

const TITLE = `count the hatch hinges ${PI_COMMANDS_MARKER}`;

let launched: LaunchedApp | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
});

test("a Pi crewmate in a release build reports through its shell commands", async () => {
  // The empty setting replaces the hermetic start's `none`, so the app reads the shipped switch.
  launched = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_APP_TOOL_COMMANDS: "" },
    scenarios: [piCrewCommands],
  });
  const { page, mockProvider } = launched;
  const input = page.getByRole("textbox", { name: "Task prompt" });
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${TITLE}`);
  await input.press("Enter");

  const key = () =>
    page.evaluate(
      async (wanted) =>
        (await window.infinitary.tasks.board()).tasks.find((task) => task.title.includes(wanted))
          ?.key ?? null,
      PI_COMMANDS_MARKER,
    );
  await expect.poll(key, { timeout: 30_000 }).not.toBeNull();
  await expect(
    reportLine(page, (await key()) as string).filter({
      hasText: reportSummary(PI_COMMAND_SUMMARY),
    }),
  ).toBeVisible({ timeout: 60_000 });

  const bodies = mockProvider?.requestBodies() ?? [];
  const crewmate = bodies.filter((body) => isTaskRequest(body, TITLE));
  expect(crewmate.length).toBeGreaterThan(0);
  for (const body of crewmate) {
    expect(requestToolNames(body)).toContain("bash");
    expect(requestToolNames(body).filter(isBridgedAppTool)).toEqual([]);
    expect(servedInstructions(body)).toContain("infinitary-task-axi report");
  }

  // The first mate, on Pi, keeps its tools: no request of its offers the command tool.
  const firstmate = bodies.filter((body) => body.includes(FIRSTMATE_PERSONA));
  expect(firstmate.length).toBeGreaterThan(0);
  for (const body of firstmate) {
    expect(requestToolNames(body)).toContain("spawn_crewmate");
    expect(requestToolNames(body)).not.toContain(SEAT_COMMAND_TOOL_NAME);
  }
});
