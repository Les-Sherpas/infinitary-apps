import { armWatchdog, isFreezeRecorderEnabled } from "@core/freeze/watchdog";
import { app } from "electron";

/**
 * Arms the freeze recorder's watchdog where this build runs the recorder,
 * before the core's own code loads, so the recorder that takes it names a
 * stall from its first heartbeat (docs/freeze-recorder.md, "At startup").
 * Only a program that starts a core calls this: a run at its entry
 * (./index.ts) and a window as it starts its own core (./app.ts). A window
 * beside a run, or viewing another computer's first mate, runs no recorder,
 * so a watchdog armed there would only hold a thread no recorder takes.
 */
export function armFreezeRecorder(): void {
  const build = { packaged: app.isPackaged, version: app.getVersion(), env: process.env };
  if (isFreezeRecorderEnabled(build)) armWatchdog();
}
