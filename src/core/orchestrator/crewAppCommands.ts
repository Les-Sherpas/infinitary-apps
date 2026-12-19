import { appToolWordsFor } from "../axi/appToolSwitch";
import { withAppToolWords } from "../axi/appToolWords";
import { contractChange } from "../connection/contractChanges";
import { LOCAL_MACHINE_ID } from "../session/session";
import type { TaskRuntime } from "./crewRuntime";
import type { CrewmateSpec } from "./crewSession";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/** A computer that runs work serves a crewmate its app tools as task commands (`app-tool-commands.md`). */
const APP_TOOL_COMMANDS_OPEN = contractChange("app-tool-commands");
/** A computer that runs work serves them through a command tool over the tools held (`app-command-tool.md`). */
const APP_COMMAND_TOOL_OPEN = contractChange("app-command-tool");

type Reach = Pick<CrewSupervisorOptions, "appToolCommands" | "taskCommands" | "machines">;

/** Where a crewmate served commands runs them: its shell, or its command tool. */
export type AppCommandsCarrier = "shell" | "tool";

/**
 * Where a crewmate is served its bridged app tools as task commands, when
 * its runtime's switch is on (docs/axi-commands.md, "The switch"): in its
 * shell where a task channel grants them, here by this Mac's channel or there
 * by a computer that lists the change and supports task commands independently
 * of its browser; otherwise through its command tool over the tools it holds,
 * here or on a computer that lists that change ("With no task channel"). An
 * unsafe data reader has no shell, so it is served only the tool. Undefined
 * keeps its tools.
 */
export function servesAppCommands(
  reach: Reach,
  backend: string,
  crewmate: CrewmateSpec,
): AppCommandsCarrier | undefined {
  if (reach.appToolCommands?.(backend) !== true) return undefined;
  if (crewmate.machineId === LOCAL_MACHINE_ID)
    return !crewmate.fenced && reach.taskCommands?.grantAppTools !== undefined ? "shell" : "tool";
  const machines = reach.machines;
  if (
    !crewmate.fenced &&
    machines?.keepsTaskCommands?.(crewmate.machineId) === true &&
    machines.listsChange?.(crewmate.machineId, APP_TOOL_COMMANDS_OPEN) === true
  )
    return "shell";
  return machines?.listsChange?.(crewmate.machineId, APP_COMMAND_TOOL_OPEN) === true
    ? "tool"
    : undefined;
}

/**
 * Opens a crewmate's conversation with everything served from its opening on
 * - the prompt, its runbooks and tools, and later its wakes - naming the
 * app's tools in the words its runtime's switch chose (docs/axi-commands.md,
 * "The switch"); the task's runtime keeps that choice for its later turns.
 */
export function openInWords<T>(
  reach: Reach,
  task: TaskRuntime,
  backend: string,
  crewmate: CrewmateSpec,
  open: (crewmate: CrewmateSpec) => Promise<T>,
): Promise<T> {
  const carrier = servesAppCommands(reach, backend, crewmate);
  task.appToolWords = appToolWordsFor(carrier !== undefined);
  return withAppToolWords(task.appToolWords, () =>
    open(
      carrier === "tool"
        ? { ...crewmate, appCommands: true, appCommandTool: true }
        : carrier === "shell"
          ? { ...crewmate, appCommands: true }
          : crewmate,
    ),
  );
}
