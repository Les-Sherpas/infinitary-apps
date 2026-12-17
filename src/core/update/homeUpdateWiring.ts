import { homeFollowersOf } from "@shared/homeFollowers";
import { HOME_STOPS_MAX } from "@shared/homeUpdate";
import * as m from "@shared/i18n/messages.generated";
import type { UpdateChannel } from "@shared/update";
import { askingView } from "../askedFromAView";
import type { CoreDispatcherOptions } from "../dispatcher";
import { createHomeUpdates } from "./homeUpdate";

/**
 * This computer's own update as the core answers it (docs/view.md, "Updating
 * the first mate's computer"): `inf:update:status` for its own window, naming
 * the view that started an update under way, and the `inf:home-update:*`
 * requests any paired view asks. On a Mac whose first mate a command started,
 * only the window opened beside it replaces the copy, so every step is asked
 * of it, opening it first when it is closed.
 */
export function dispatcherHomeUpdates({ services, host, emit, ownWindow }: CoreDispatcherOptions) {
  const homeUpdates = createHomeUpdates({
    updates: services.updateChecker,
    ...(ownWindow && host.macUpdates
      ? {
          window: {
            open: () => ownWindow.open(),
            ask: async (step, from) =>
              (await ownWindow.ask({ kind: "update", step, ...(from ? { from } : {}) })).status,
            channel: async (next) =>
              (await ownWindow.ask({ kind: "update", step: "channel", channel: next })).status,
            checks: () => ownWindow.checksUpdates(),
            ...(host.openOwnWindow ? { start: host.openOwnWindow } : {}),
          },
        }
      : {}),
    stops: () => ({
      tasks: services.supervisor.updates.wouldStopHere(),
      jobs: services.jobs.runningCount(),
      jobsBy: [...services.jobs.runningByOwner()].slice(0, HOME_STOPS_MAX).map(([owner, jobs]) => ({
        task: services.tasks.get(owner)?.title ?? m.settingsHomeUpdateFirstMate(),
        jobs,
      })),
    }),
    asked: (from) => emit("inf:update:asked", { from }),
    followers: (asker) => homeFollowersOf(services.computers.list(), asker),
  });
  const askingViewName = (): string | undefined => {
    const id = askingView();
    return id ? services.devices.list().find((device) => device.id === id)?.name : undefined;
  };
  return {
    "inf:update:status": () => homeUpdates.own(),
    "inf:home-update:status": () => homeUpdates.status(askingView()),
    "inf:home-update:check": () => homeUpdates.check(askingView()),
    "inf:home-update:channel": (next: UpdateChannel) => homeUpdates.channel(next, askingView()),
    // An Update now from an older view, its argument, waits as Update does.
    "inf:home-update:install": () => homeUpdates.install(askingViewName()),
    "inf:home-update:later": () => homeUpdates.later(),
    "inf:update:password-free-off": () =>
      services.updateChecker.passwordFreeOff?.() ?? services.updateChecker.getStatus(),
  };
}
