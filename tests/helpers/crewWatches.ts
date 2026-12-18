import { onTestFinished, vi } from "vitest";
import { CrewMemory } from "../../src/core/placed/crewMemory";

/**
 * Follows each crew memory watch started from here to the end of the calling
 * test: how many started, and how many still run because nothing called the
 * stop their start handed back. Each watch looks and stops as it would
 * unfollowed; whether that stop ends its timer is `crewMemory.test.ts`'s.
 */
export function followCrewWatches(): { started: () => number; running: () => number } {
  const watches: { stopped: boolean }[] = [];
  const start = CrewMemory.prototype.start;
  const spy = vi.spyOn(CrewMemory.prototype, "start").mockImplementation(function (
    this: CrewMemory,
  ) {
    const stop = start.call(this);
    const watch = { stopped: false };
    watches.push(watch);
    return () => {
      watch.stopped = true;
      stop();
    };
  });
  onTestFinished(() => spy.mockRestore());
  return {
    started: () => watches.length,
    running: () => watches.filter((watch) => !watch.stopped).length,
  };
}
