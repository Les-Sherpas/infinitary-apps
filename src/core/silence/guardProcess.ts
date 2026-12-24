import { type ChildProcess, spawn } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { endRunByForce } from "../helper/runForce";
import { hostEnv } from "../hostEnv";
import { encodedCommand, windowsPowerShell, windowsPowerShellEnv } from "../storage/ownerOnly";
import { SilenceGuard } from "./guard";
import type { FromGuard, GuardOrder, StartsAgain, ToGuard } from "./messages";
import { folderAnswers, SilenceRecordFile } from "./record";
import { serverProcess } from "./serverProcess";

/**
 * The guard's own process (docs/run.md, "When the system pauses it"), which
 * a system that pauses the server whole leaves running. The same file runs
 * under Electron's `utilityProcess` in the app and under a plain `fork` in
 * tests, and it ends with the server, whichever way that goes.
 */

/** How long Task Scheduler's helper may take to say it is up; past it the server is not ended. */
const HELPER_READY_MS = 20_000;
/** How long that helper waits for the server to be gone; past it, it starts nothing. */
const HELPER_WAITS_MS = 60_000;

let guard: SilenceGuard | undefined;
/** What came while the guard was still beginning, in order. */
let early: ToGuard[] | undefined;

const send = connect((message) => {
  if (message.type === "guard") {
    if (guard || early) return;
    early = [];
    void begin(message).then((begun) => {
      guard = begun;
      for (const waiting of early?.splice(0) ?? []) pass(waiting);
    });
  } else if (guard) pass(message);
  else early?.push(message);
});

function pass(message: ToGuard): void {
  if (message.type === "beat") guard?.beat(message.tick);
  else if (message.type === "told") guard?.told(message.id);
}

async function begin(order: GuardOrder): Promise<SilenceGuard | undefined> {
  let logged: Promise<void> = Promise.resolve();
  const log = (line: string) => {
    const at = new Date().toISOString();
    logged = logged
      .then(() => appendFile(order.log, `${at} [guard] ${line}\n`, { mode: 0o600 }))
      // A folder that takes no line is one of the reasons a server is never ended.
      .catch(() => {});
  };
  const server = await serverProcess(order.pid);
  if (!server) {
    log("the system would not say which process the server is, so nothing guards it");
    return undefined;
  }
  return new SilenceGuard(
    {
      server,
      record: await SilenceRecordFile.open(order.dataDir, order.run),
      folder: () => folderAnswers(order.dataDir),
      startsAgain: order.startsAgain && {
        ready: () => startsOnceGone(order.pid, order.startsAgain as StartsAgain),
      },
      force: order.force
        ? async (wake) => {
            const end = await endRunByForce(
              order.dataDir,
              { pid: order.pid, startedAt: order.run },
              undefined,
              undefined,
              wake,
            );
            return end === "ended" || end === "gone";
          }
        : null,
      tell: (events) => send({ type: "untold", events: [...events] }),
      done: () => void logged.then(() => process.exit(0)),
      clock: () => performance.now(),
      now: Date.now,
      log,
    },
    order.times,
  );
}

/**
 * Makes sure something starts the server once it is gone. Task Scheduler
 * leaves the home's entry ended, and this process ends with the server, so
 * there a program of its own waits for that one process to end and then asks
 * for the entry. It asks nothing when the server is still there a minute on.
 */
async function startsOnceGone(pid: number, startsAgain: StartsAgain): Promise<boolean> {
  if (startsAgain.by === "itself") return true;
  const powershell = windowsPowerShell(process.env);
  let helper: ChildProcess;
  try {
    helper = spawn(
      powershell,
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        encodedCommand(START_ONCE_GONE),
      ],
      {
        detached: true,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
        env: {
          ...windowsPowerShellEnv(hostEnv(), powershell),
          INFINITARY_SERVER: String(pid),
          INFINITARY_SCHTASKS: startsAgain.schtasks,
          INFINITARY_TASK_LABEL: startsAgain.label,
          INFINITARY_WAIT_MS: String(HELPER_WAITS_MS),
        },
      },
    );
  } catch {
    return false;
  }
  helper.unref();
  return new Promise((resolve) => {
    const answer = (ready: boolean) => {
      clearTimeout(limit);
      resolve(ready);
    };
    const limit = setTimeout(() => answer(false), HELPER_READY_MS);
    helper.once("error", () => answer(false));
    helper.once("exit", () => answer(false));
    helper.stdout?.on("data", (chunk) => {
      if (String(chunk).includes("ready")) answer(true);
    });
  });
}

/** Holds the process itself, by handle, before it says it is ready, so a later one under its number is not waited on. */
const START_ONCE_GONE = String.raw`
$ErrorActionPreference = 'Stop'
$server = [System.Diagnostics.Process]::GetProcessById([int]$env:INFINITARY_SERVER)
[void]$server.Handle
[Console]::Out.WriteLine('ready')
[Console]::Out.Flush()
if ($server.WaitForExit([int]$env:INFINITARY_WAIT_MS)) {
  & $env:INFINITARY_SCHTASKS /Run /TN $env:INFINITARY_TASK_LABEL
}
`;

function connect(heard: (message: ToGuard) => void): (message: FromGuard) => void {
  const electronPort = (
    process as unknown as {
      parentPort?: {
        postMessage: (message: unknown) => void;
        on: (event: "message", listener: (event: { data: unknown }) => void) => void;
      };
    }
  ).parentPort;
  if (electronPort) {
    electronPort.on("message", (event) => heard(event.data as ToGuard));
    return (message) => electronPort.postMessage(message);
  }
  process.on("message", (message) => heard(message as ToGuard));
  process.on("disconnect", () => process.exit(0));
  return (message) => {
    process.send?.(message);
  };
}
