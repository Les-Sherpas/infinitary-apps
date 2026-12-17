import type { UpdateChecker } from "@core/update/updateChecker";
import { HERE } from "@shared/deviceNames";
import { ownInstallUnderHome, ownStatusUnderHome } from "@shared/followsHome";
import * as m from "@shared/i18n/messages.generated";
import { type CoreInvokeChannel, parseInvokeRequest } from "@shared/ipc";
import type { UpdateStatus } from "@shared/update";

/** Channels about the app installed on this Mac: its update notice and release page. */
export const OWN_APP = new Set<CoreInvokeChannel>([
  "inf:update:status",
  "inf:update:check",
  "inf:update:channel",
  "inf:update:open-release",
  "inf:update:install",
  "inf:update:later",
  "inf:update:password-free-off",
]);

/**
 * The first mate's computer a window controls, as this copy's own update
 * answers read it: the version it said it runs, null while it never said one
 * (docs/view.md, "Following the home's version"), and how this copy catches
 * up with it exactly.
 */
export type OwnAppHome = {
  version: () => Promise<string | null>;
  /** Gets that computer's exact version and starts again on it, as its Devices row's Update app does. */
  follow: () => void;
};

export async function answerOwnApp(
  updates: UpdateChecker,
  channel: CoreInvokeChannel,
  rawArgs: unknown[],
  home?: OwnAppHome,
): Promise<unknown> {
  // Never past the first mate's computer: an offer newer than its version is no offer here.
  const underHome = async (status: UpdateStatus) =>
    home ? ownStatusUnderHome(status, await home.version()) : status;
  switch (channel) {
    case "inf:update:channel": {
      const [next] = parseInvokeRequest("inf:update:channel", rawArgs);
      if (!updates.setChannel)
        throw new Error("This installation does not support changing its update channel here.");
      return underHome(await updates.setChannel(next));
    }
    case "inf:update:status":
      return underHome(await updates.getStatus());
    case "inf:update:check":
      return underHome(await updates.checkNow());
    case "inf:update:open-release":
      await updates.openReleasePage();
      return { ok: true };
    case "inf:update:install": {
      // An Update now from an older view waits as Update does: the checker reads only the yes to
      // updates with no password, which this computer's own window alone gives.
      const [options] = parseInvokeRequest("inf:update:install", rawArgs);
      if (home) {
        const said = await home.version();
        const own = (await updates.getStatus()).currentVersion;
        const decision = ownInstallUnderHome(own, said);
        // The follower installs that computer's exact version, never the channel's newest.
        if (decision === "follow") {
          home.follow();
          return { ok: true };
        }
        if (decision === "refuse")
          return { ok: false, problem: m.viewOwnUpdatePastHome({ version: said ?? own }) };
      }
      return updates.install(options);
    }
    case "inf:update:later":
      return underHome(await (updates.later?.() ?? updates.getStatus()));
    case "inf:update:password-free-off":
      return underHome(await (updates.passwordFreeOff?.() ?? updates.getStatus()));
    default:
      throw new Error(`${channel} is not ${HERE.this}'s own.`);
  }
}
