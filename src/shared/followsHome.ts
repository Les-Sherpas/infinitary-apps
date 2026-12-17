import { isNewerVersion } from "./semver";
import type { UpdateStatus } from "./update";

/**
 * The app open on a computer that controls a first mate's computer follows
 * that computer's version and never goes past it (docs/principles.md, "The
 * home computer updates first"; docs/view.md, "Following the home's
 * version"): while the first mate's computer says the version it runs, this
 * copy neither offers nor installs a newer one. `home` is that version, the
 * last one it said, or null while it never said one, when nothing is held.
 */
export function pastHome(version: string | null | undefined, home: string | null): boolean {
  return home !== null && typeof version === "string" && isNewerVersion(version, home);
}

/**
 * This copy's own update status as a window controlling `home` shows it: an
 * offer past the first mate's computer's version is no offer, so the notice,
 * the Version row and Update and restart offer nothing past it. What the
 * copy runs, its channel and any update already under way are as they were.
 */
export function ownStatusUnderHome(status: UpdateStatus, home: string | null): UpdateStatus {
  if (!pastHome(status.latestVersion, home)) return status;
  const { install: _install, notice: _notice, ...rest } = status;
  return {
    ...rest,
    latestVersion: null,
    updateAvailable: false,
    releaseUrl: null,
    upgradeCommand: "",
  };
}

/**
 * What this copy's own Update and restart does from a window controlling a
 * first mate's computer that runs `home`: `own` installs the copy's own
 * channel's newest, only while that computer never said its version;
 * `follow` gets that computer's exact version and starts again on it, while
 * this copy runs an older one; `refuse` installs nothing, since this copy
 * already runs that version or a newer one.
 */
export type OwnInstall = "own" | "follow" | "refuse";

export function ownInstallUnderHome(own: string, home: string | null): OwnInstall {
  if (home === null) return "own";
  return isNewerVersion(home, own) ? "follow" : "refuse";
}
