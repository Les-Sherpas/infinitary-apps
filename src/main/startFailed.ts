import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeAll } from "@core/removeWhole";
import { computerTrustSettled } from "@core/trustedRoots";
import * as m from "@shared/i18n/messages.generated";
import { languageOverride, startLanguage } from "@shared/i18n/start";
import { RUN_WORDS } from "./runCommand";
import { type UserDataChoice, windowStaysHidden } from "./userDataDir";

/**
 * A window start that threw before the app was ready (./index.ts) says why and ends with 1: on its
 * error output, for a terminal or a log, and in one box for the person who opened it. Left to
 * Electron, a rejected entry reaches only the process's uncaught-exception listeners, which log it
 * (./processErrors.ts): the process stays up with no window, and once it holds the folder's lock
 * every later launch goes to it instead of starting.
 *
 * A window that stays hidden (`windowStaysHidden`) shows no box, which would hold a test's run until
 * someone closed it. The box opens nothing of the data folder: Chromium runs on a throwaway profile
 * outside it, as the reset's held box does (./reset/held.ts), since this start may have stopped
 * before asking for the folder's lock while another Infinitary holds it.
 *
 * Every step before readiness is done when this resolves, so the main module awaits it; the box
 * waits for readiness, which waits for the main module, so it goes on after.
 */
export async function windowStartFailed(
  error: unknown,
  chosen: () => Promise<{ choice: UserDataChoice }>,
): Promise<void> {
  const reason = error instanceof Error ? error.message : String(error);
  await new Promise((done) =>
    process.stderr.write(`${RUN_WORDS.couldNotStart(reason).join("\n")}\n`, done),
  );
  let profile: string | null = null;
  try {
    const { app } = await import("electron");
    // A folder choice that cannot be read shows the box only from a packaged app: an unpackaged
    // run is a development or test run, which a box would hold.
    const hidden = await chosen().then(
      ({ choice }) => windowStaysHidden({ packaged: app.isPackaged, env: process.env, choice }),
      () => !app.isPackaged,
    );
    if (!hidden) {
      profile = mkdtempSync(join(tmpdir(), "infinitary-start-failed-"));
      app.setPath("userData", profile);
    }
  } catch (problem) {
    console.warn(`[app] could not show why the start failed: ${(problem as Error).message}`);
  }
  if (profile) void showStartFailed(reason, profile);
  else await endStart();
}

async function showStartFailed(reason: string, profile: string): Promise<void> {
  const { app, dialog } = await import("electron");
  await app.whenReady();
  try {
    await startLanguage(
      app.getPreferredSystemLanguages(),
      languageOverride(process.env, app.isPackaged),
    );
    app.focus({ steal: true });
    await dialog.showMessageBox({
      type: "error",
      title: "Infinitary",
      message: m.resetCouldNotStartTitle(),
      detail: reason,
      buttons: [m.resetHeldQuit()],
      defaultId: 0,
      cancelId: 0,
    });
  } catch (problem) {
    console.warn(`[app] could not show why the start failed: ${(problem as Error).message}`);
  }
  removeAll(profile);
  await endStart();
}

/**
 * Ends with 1 once this computer's certificate list, if a start began reading it, is read: an exit
 * while its reading thread starts crashes Electron on Linux (`computerTrustSettled`).
 */
async function endStart(): Promise<void> {
  await computerTrustSettled();
  process.exit(1);
}
