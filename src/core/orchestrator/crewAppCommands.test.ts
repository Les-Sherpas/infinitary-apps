import { expect, it } from "vitest";
import { type AppToolRuntime, appToolCommandsOn } from "../axi/appToolSwitch";
import { appToolWordsChosen } from "../axi/appToolWords";
import { contractChange } from "../connection/contractChanges";
import { LOCAL_MACHINE_ID } from "../session/session";
import { openInWords, servesAppCommands } from "./crewAppCommands";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";

// Intent: INF-9584's approved plan, part 6 (`switch`), and its review, with
// part 9 (`switch-on`): commands on in alpha builds, off in release builds,
// INF-14533's answer `claude-release`: on in release builds for Claude
// crewmates, and INF-15568's answer: for Antigravity crewmates too; and INF-15538's approved plan, part 6 (`shell-less`): an unsafe
// data reader and a crewmate with no task channel get them through a command
// tool, following their runtime's switch. A bounded check over every case
// below, run on the real switch and the real open, of four rules:
// 1. With no environment setting, a crewmate is served commands only on an
//    alpha build, on Claude or on Antigravity; otherwise it opens with the
//    spec it had and in tools words.
// 2. An unsafe data reader, which has no shell, is never served commands in a
//    shell, only through its command tool.
// 3. Here, a crewmate is served commands in its shell where this Mac's task
//    channel grants them, and otherwise through its command tool.
// 4. A computer that runs work is never asked for commands in a shell unless
//    it lists the app-tool-commands contract change and supports task
//    commands, whether or not it supports a task browser (INF-10427,
//    policy-browser-off), and never for the command tool unless it lists
//    app-command-tool.
// Bound: 3 runtimes x 2 reader states x 2 builds x 4 environment settings x
// 18 places (2 local grant states and 16 combinations of the remote facts).

const RUNTIMES: AppToolRuntime[] = ["claude", "pi", "antigravity"];
const ALPHA = "0.8.16-alpha.131";
const BUILDS = [ALPHA, "0.8.16"];
const SETTINGS: (string | undefined)[] = [undefined, "all", "pi", "claude,antigravity"];
type Place =
  | { local: true; grant: boolean }
  | { local: false; lists: boolean; tool: boolean; commands: boolean; browsers: boolean };
const PLACES: Place[] = [
  { local: true, grant: true },
  { local: true, grant: false },
  ...[true, false].flatMap((lists) =>
    [true, false].flatMap((tool) =>
      [true, false].flatMap((commands) =>
        [true, false].map((browsers) => ({
          local: false as const,
          lists,
          tool,
          commands,
          browsers,
        })),
      ),
    ),
  ),
];
const CHANGE = contractChange("app-tool-commands");
const TOOL_CHANGE = contractChange("app-command-tool");
const REMOTE = "mac-studio";

function reachAt(place: Place, version: string, setting: string | undefined) {
  const env = setting === undefined ? {} : { INFINITARY_APP_TOOL_COMMANDS: setting };
  return {
    appToolCommands: (backend: string) => appToolCommandsOn("crewmate", backend, { version, env }),
    ...(place.local && place.grant ? { taskCommands: { grantAppTools: () => undefined } } : {}),
    machines: {
      keepsBrowsers: (id: string) => id === REMOTE && !place.local && place.browsers,
      keepsTaskCommands: (id: string) => id === REMOTE && !place.local && place.commands,
      listsChange: (id: string, change: string) =>
        id === REMOTE &&
        !place.local &&
        ((change === CHANGE && place.lists) || (change === TOOL_CHANGE && place.tool)),
    },
  } as unknown as Parameters<typeof servesAppCommands>[0];
}

it("serves commands only where every rule allows, across every bounded case", async () => {
  let cases = 0;
  for (const runtime of RUNTIMES)
    for (const fenced of [false, true])
      for (const version of BUILDS)
        for (const setting of SETTINGS)
          for (const place of PLACES) {
            cases++;
            const crewmate = {
              taskId: "t1",
              cwd: "/work/t1",
              machineId: place.local ? LOCAL_MACHINE_ID : REMOTE,
              fenced,
            } as CrewmateSpec;
            const reach = reachAt(place, version, setting);
            const named = setting?.split(",") ?? [];
            const settingOn =
              named.includes("all") ||
              named.includes(runtime) ||
              version === ALPHA ||
              runtime === "claude" ||
              runtime === "antigravity";
            const shellHolds = place.local ? place.grant : place.lists && place.commands;
            const toolHolds = place.local || place.tool;
            const expected = !settingOn
              ? undefined
              : !fenced && shellHolds
                ? "shell"
                : toolHolds
                  ? "tool"
                  : undefined;
            const at = `${runtime} fenced=${fenced} ${version} ${setting} ${JSON.stringify(place)}`;
            expect(servesAppCommands(reach, runtime, crewmate), at).toBe(expected);
            const task = {} as TaskRuntime;
            let opened: CrewmateSpec | undefined;
            let words: string | undefined;
            await openInWords(reach, task, runtime, crewmate, async (served) => {
              opened = served;
              words = appToolWordsChosen();
            });
            if (expected === "shell") {
              expect(opened, at).toEqual({ ...crewmate, appCommands: true });
              expect([task.appToolWords, words], at).toEqual(["commands", "commands"]);
            } else if (expected === "tool") {
              expect(opened, at).toEqual({ ...crewmate, appCommands: true, appCommandTool: true });
              expect([task.appToolWords, words], at).toEqual(["commands", "commands"]);
            } else {
              // Rule 1: the open receives the very spec it had, in tools words.
              expect(opened, at).toBe(crewmate);
              expect([task.appToolWords, words], at).toEqual(["tools", "tools"]);
            }
            if (setting === undefined && version !== ALPHA && runtime === "pi")
              expect(expected, at).toBeUndefined();
            if (fenced) expect(expected, at).not.toBe("shell");
          }
  expect(cases).toBe(864);
});
