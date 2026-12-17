import type { HostCapabilities } from "@core/host";
import { app } from "electron";
import { UNTOUCHED_AWAY_MS } from "../attendance";
import { createMediaProbe, createTypefaceProbe } from "../mediaProbe";
import { presenceWatch } from "../presence";
import { memoryPressureStandIn, readResourceMemory } from "./resourceMemory";

/**
 * What this computer reads for its crew in hidden windows and from the
 * system, the same in the app's window and in `<app> work`: a card's demo
 * recording and a preview's project font, each in a hidden window of its own
 * (../mediaProbe.ts), its memory for the work it takes on, and whether
 * someone is using it, which a standing direction may name
 * (docs/helper.md, "Which computer a new task starts on").
 */
export function hostProbes(): Pick<
  HostCapabilities,
  "mediaProbe" | "typefaceProbe" | "resourceMemory" | "someoneUsing"
> {
  return {
    mediaProbe: createMediaProbe(),
    typefaceProbe: createTypefaceProbe(),
    resourceMemory: (gate) =>
      readResourceMemory(memoryPressureStandIn(process.env, app.isPackaged), gate),
    someoneUsing: () => {
      const watch = presenceWatch();
      if (!watch.watched) return undefined;
      return !watch.presence().away && watch.idle().seconds * 1000 < UNTOUCHED_AWAY_MS;
    },
  };
}
