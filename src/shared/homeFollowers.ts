import { appFollowWhy } from "./appFollow";
import { type DeviceView, deviceLabel, isPhone } from "./devices";
import { deviceUpdatesItself } from "./deviceUpdateNudge";
import { HOME_FOLLOWERS_MAX, type HomeFollower } from "./homeUpdate";

/**
 * Every computer that follows the home's version, as its update status names
 * them for a view (docs/view.md, "Updating the first mate's computer";
 * `home-update-check.md`), read from the same Devices list Settings → Devices
 * draws: the app open on a computer that controls it, by what that app said
 * of catching up, and a computer that runs work, by the version it runs and
 * whether the home updates it by itself. Phones are never among them, since
 * their versions are their own. `asker` is the device id of
 * the view that asked, marked so its window names it as this computer.
 */
export function homeFollowersOf(devices: readonly DeviceView[], asker?: string): HomeFollower[] {
  const followers: HomeFollower[] = [];
  for (const device of devices) {
    if (isPhone(device)) continue;
    const follower = followerOf(device);
    if (!follower) continue;
    followers.push(device.id === asker ? { ...follower, asker: true } : follower);
    if (followers.length === HOME_FOLLOWERS_MAX) break;
  }
  return followers;
}

function followerOf(device: DeviceView): HomeFollower | null {
  const base = { id: device.id, name: deviceLabel(device) };
  const app = device.appVersion;
  // A system package waits for a click there however its version compares (`deviceUpdatesItself`).
  const byHand = device.systemPackage ? { byHand: true as const } : {};
  // The app open there controls this computer now: what it said of catching up leads.
  if (app) {
    const version = app.app ? { version: app.app } : {};
    if (app.same) return { ...base, ...version, step: "same", ...byHand };
    if (app.than === "newer") return { ...base, ...version, step: "newer" };
    const follow = app.follow;
    if (follow?.step === "getting")
      return {
        ...base,
        ...version,
        step: "getting",
        ...(follow.percent === undefined ? {} : { percent: follow.percent }),
      };
    if (follow?.step === "waiting" || follow?.step === "restarting")
      return { ...base, ...version, step: follow.step };
    if (follow?.step === "cannot")
      return {
        ...base,
        ...version,
        step: "cannot",
        problem: appFollowWhy(follow.reason ?? "installation", follow.version),
      };
    if (follow?.step === "failed")
      return {
        ...base,
        ...version,
        step: "failed",
        ...(follow.problem ? { problem: follow.problem } : {}),
      };
    return { ...base, ...version, step: "behind" };
  }
  const other = device.otherVersion;
  if (other) {
    const version = other.app ? { version: other.app } : {};
    if (device.updating) return { ...base, ...version, step: "restarting" };
    if (other.than === "newer") return { ...base, ...version, step: "newer" };
    return {
      ...base,
      ...version,
      step: deviceUpdatesItself({
        system: device.system,
        systemPackage: device.systemPackage,
        other,
      })
        ? "behind"
        : "asks",
    };
  }
  if (device.workVersion) return { ...base, version: device.workVersion, step: "same", ...byHand };
  // A computer that controls this one with no app open now, or runs work out of reach,
  // catches up the next time it connects.
  if (device.inReach !== true) return { ...base, step: "away" };
  return null;
}
