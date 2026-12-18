import { expect, test } from "@playwright/test";
import { reportSummary } from "@shared/feed";
import { isBridgedAppTool } from "../../src/core/axi/appToolRegistry";
import { SEAT_COMMAND_TOOL_NAME } from "../../src/core/axi/seatCommands";
import { CLAUDE_SEAT_TOOL_PREFIX } from "../../src/core/storage/sessionReader";
import { launchClaudeCrew } from "./claudeCrew";
import { claudeSeatRequests, launchClaudeSeat } from "./claudeSeat";
import { CLAUDE_CREW_PROMPT_MARKER } from "./crewScripts";
import { askFirstmate } from "./lastTurn";
import type { LaunchedApp } from "./launch";
import { type MockProviderServer, SPAWN_PROMPT_MARKER, startMockProvider } from "./mockProvider";
import { requestToolNames, servedInstructions } from "./providerRequest";
import { reportLine } from "./rails";
import {
  CLAUDE_COMMAND_SUMMARY,
  CLAUDE_COMMANDS_MARKER,
  claudeCrewCommands,
} from "./scenarios/claudeCrewCommands";

/**
 * INF-14533's answer `claude-release`: a release build serves Claude crewmates the app's tools
 * as commands, and INF-9709's seat answer `first-mate-stays` keeps the first mate on its tools
 * there. The app runs at the repository's own version, which is no alpha, and reads the shipped
 * switch (docs/axi-commands.md, "The switch"). The crewmate's report crosses the real Claude
 * client's shell and the task command channel to land on its task.
 */

const TITLE = `count the keel bolts ${CLAUDE_COMMANDS_MARKER} ${CLAUDE_CREW_PROMPT_MARKER}`;

/** The empty setting replaces the hermetic start's `none`, so the app reads the shipped switch. */
const SHIPPED_SWITCH = { INFINITARY_APP_TOOL_COMMANDS: "" };

let launched: LaunchedApp | undefined;
let mockProvider: MockProviderServer | undefined;

test.afterEach(async () => {
  await launched?.close();
  launched = undefined;
  await mockProvider?.close();
  mockProvider = undefined;
});

test("a Claude crewmate in a release build reports through its shell commands", async () => {
  launched = await launchClaudeCrew({ env: SHIPPED_SWITCH, scenarios: [claudeCrewCommands] });
  const { page, mockProvider: provider } = launched;
  const input = page.getByRole("textbox", { name: "Task prompt" });
  await expect(input).toBeEnabled({ timeout: 30_000 });
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${TITLE}`);
  await input.press("Enter");

  // The stand-in first mate files the task under the commission's words, which the board may
  // shorten, so the task is found by the marker its title keeps.
  const key = () =>
    page.evaluate(
      async (marker) =>
        (await window.infinitary.tasks.board()).tasks.find((task) => task.title.includes(marker))
          ?.key ?? null,
      CLAUDE_COMMANDS_MARKER,
    );
  await expect.poll(key, { timeout: 30_000 }).not.toBeNull();
  await expect(
    reportLine(page, (await key()) as string).filter({
      hasText: reportSummary(CLAUDE_COMMAND_SUMMARY),
    }),
  ).toBeVisible({ timeout: 60_000 });

  const bodies = provider?.requestBodies() ?? [];
  const headers = provider?.requestHeaders() ?? [];
  const fromClaude = (index: number) =>
    headers[index]?.["user-agent"]?.startsWith("claude-cli/") === true;
  const crewmate = bodies.filter(
    (body, index) => fromClaude(index) && body.includes(CLAUDE_COMMANDS_MARKER),
  );
  expect(crewmate.length).toBeGreaterThan(0);
  for (const body of crewmate) {
    const tools = requestToolNames(body);
    expect(tools).toContain("Bash");
    const bridged = tools.filter(
      (name) =>
        name.startsWith(CLAUDE_SEAT_TOOL_PREFIX) &&
        isBridgedAppTool(name.slice(CLAUDE_SEAT_TOOL_PREFIX.length)),
    );
    expect(bridged).toEqual([]);
    expect(servedInstructions(body)).toContain("infinitary-task-axi report");
  }

  // The first mate, here on Pi, keeps its tools: no request of its offers the command tool.
  const firstmate = bodies.filter((body, index) => !fromClaude(index) && body.includes(TITLE));
  expect(firstmate.length).toBeGreaterThan(0);
  for (const body of firstmate) expect(requestToolNames(body)).not.toContain("app_command");
});

test("a Claude first mate in a release build keeps its tools", async () => {
  mockProvider = await startMockProvider();
  launched = await launchClaudeSeat({ mockProvider, env: SHIPPED_SWITCH });
  await askFirstmate(launched.page, "How is the crew doing?");
  const requests = () => claudeSeatRequests(mockProvider as MockProviderServer);
  await expect.poll(() => requests().length, { timeout: 30_000 }).toBeGreaterThan(0);
  for (const body of requests()) {
    const names = requestToolNames(body);
    expect(names).toContain(`${CLAUDE_SEAT_TOOL_PREFIX}emit_card`);
    expect(names).not.toContain(`${CLAUDE_SEAT_TOOL_PREFIX}${SEAT_COMMAND_TOOL_NAME}`);
  }
});
