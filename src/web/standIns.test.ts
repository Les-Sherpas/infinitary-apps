import { invokeContract } from "@shared/ipc";
import { describe, expect, it } from "vitest";
import { answersHere, HOST_NOT_ANSWERED_HERE } from "./standIns";

/**
 * From the careful review of the browser door (its keyboard-save-in-browser
 * finding): every request the desktop program answers for its window is
 * answered in the browser page, or named with where the browser window
 * leaves it, so a new one cannot reach a browser as a refusal that names
 * a channel.
 */
describe("the desktop program's requests in a browser", () => {
  const hostChannels = Object.entries(invokeContract)
    .filter(([, contract]) => (contract as { surface?: string }).surface === "host")
    .map(([channel]) => channel);

  it("are each answered in the page or named as never reached there", () => {
    const undecided = hostChannels.filter(
      (channel) => !answersHere(channel) && !(channel in HOST_NOT_ANSWERED_HERE),
    );
    expect(undecided).toEqual([]);
  });

  it("names none the page answers, nor one the program no longer has", () => {
    const named = Object.keys(HOST_NOT_ANSWERED_HERE);
    expect(named.filter((channel) => answersHere(channel))).toEqual([]);
    expect(named.filter((channel) => !hostChannels.includes(channel))).toEqual([]);
  });
});
