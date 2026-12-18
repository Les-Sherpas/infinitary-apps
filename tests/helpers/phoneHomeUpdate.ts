import { type HomeUpdate, homeUpdateSchema } from "@shared/homeUpdate";

/**
 * INF-4012's direction 1 on the test home: the home's own update as `home-update` sets it, standing in for an updater
 * with a newer version out; null answers from the core's own updater. Install moves it to saving the crew's work and
 * Update later back to offered; nothing is ever installed. A check reaches the release source and answers with a newer
 * checkedAt, as the core's updater does; a control body marked `checkFails` stands in for an unreachable source, whose
 * answer keeps the checkedAt the phone already read.
 */
export function phoneHomeUpdateStandIn() {
  let update: HomeUpdate | null = null;
  let checkFails = false;
  const asks: string[] = [];
  return {
    /** The stand-in's answer to an `inf:home-update:*` request, or undefined when the core's own updater answers. */
    answer(channel: string): HomeUpdate | undefined {
      if (!update || !channel.startsWith("inf:home-update:")) return undefined;
      asks.push(channel);
      if (channel === "inf:home-update:install" && update.step === "offered")
        update = { ...update, step: "saving", waitingFor: update.stops.tasks };
      if (channel === "inf:home-update:later" && update.step === "saving")
        update = { ...update, step: "offered", waitingFor: [] };
      if (channel === "inf:home-update:check" && !checkFails)
        update = { ...update, checkedAt: Date.now() };
      return update;
    },
    /** `POST home-update`: an empty body hands the update back to the core's own updater. */
    set(said: string) {
      const told = said ? JSON.parse(said) : null;
      update = told ? homeUpdateSchema.parse(told) : null;
      checkFails = told?.checkFails === true;
      asks.length = 0;
    },
    /** `GET home-update-state`: what the phone asked, status reads included, and the update as it stands. */
    state: () => ({ asks, update }),
  };
}
