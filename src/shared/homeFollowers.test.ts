import { describe, expect, it } from "vitest";
import type { DeviceView } from "./devices";
import { homeFollowersOf } from "./homeFollowers";

/**
 * INF-14651's plan, the captain's pick "A row for every computer, with its
 * version and progress": the first mate's computer's update names every
 * computer that follows its version, from the Devices list, and never a phone.
 */

const PAIRED = 1_796_000_000_000;

const air: DeviceView = {
  id: "air",
  kind: "view",
  name: "MacBook Air",
  pairedAt: PAIRED,
  system: "macos",
  inReach: true,
  appVersion: {
    app: "0.8.20-alpha.205",
    than: "older",
    follow: { version: "0.8.20-alpha.211", step: "getting", percent: 42 },
  },
};

const studio: DeviceView = {
  id: "studio",
  kind: "work",
  name: "Mac Studio",
  pairedAt: PAIRED,
  system: "macos",
  inReach: true,
  workVersion: "0.8.20-alpha.211",
};

const ubuntu: DeviceView = {
  id: "box",
  kind: "work",
  name: "Ubuntu box",
  pairedAt: PAIRED,
  system: "linux",
  systemPackage: true,
  inReach: true,
  otherVersion: {
    app: "0.8.20-alpha.205",
    than: "older",
    takesWork: false,
    updateBy: "connection",
  },
};

const iphone: DeviceView = {
  id: "phone",
  kind: "view",
  name: "iPhone",
  pairedAt: PAIRED,
  system: "ios",
  inReach: true,
  appVersion: { app: "0.8.20-alpha.205", than: "older" },
};

describe("the computers that follow the first mate's computer", () => {
  it("names each computer's version and step, marks the one asking and leaves out phones", () => {
    expect(homeFollowersOf([air, studio, ubuntu, iphone], "air")).toEqual([
      {
        id: "air",
        name: "MacBook Air",
        version: "0.8.20-alpha.205",
        step: "getting",
        percent: 42,
        asker: true,
      },
      { id: "studio", name: "Mac Studio", version: "0.8.20-alpha.211", step: "same" },
      { id: "box", name: "Ubuntu box", version: "0.8.20-alpha.205", step: "asks" },
    ]);
  });

  // The plan's preview shows a computer that needs a person as one that never follows by itself.
  it("marks a computer on the same version whose system package a person updates", () => {
    const { otherVersion: _other, ...box } = ubuntu;
    const matched: DeviceView = { ...box, workVersion: "0.8.20-alpha.211" };
    expect(homeFollowersOf([matched])).toEqual([
      { id: "box", name: "Ubuntu box", version: "0.8.20-alpha.211", step: "same", byHand: true },
    ]);
  });

  it("says a computer out of reach catches up later and one that is ahead runs newer", () => {
    const away: DeviceView = {
      id: "air",
      kind: "view",
      name: "MacBook Air",
      pairedAt: PAIRED,
      inReach: false,
    };
    const ahead: DeviceView = {
      id: "studio",
      kind: "work",
      name: "Mac Studio",
      pairedAt: PAIRED,
      system: "macos",
      inReach: true,
      otherVersion: { app: "0.9.0", than: "newer", takesWork: true, updateBy: "connection" },
    };
    expect(homeFollowersOf([away, ahead])).toEqual([
      { id: "air", name: "MacBook Air", step: "away" },
      { id: "studio", name: "Mac Studio", version: "0.9.0", step: "newer" },
    ]);
  });
});
