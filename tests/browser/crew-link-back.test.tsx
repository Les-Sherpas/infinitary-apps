import type { ThisMac } from "@shared/thisMac";
import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { crewPlaneCounts } from "./crew";
import { seededHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A person's report: more than 50 tasks waited on them, but the center stage
 * of their window on another computer drew far fewer crewmates. That window
 * opened while its first mate was briefly out of reach, so the board read
 * that seats the whole crew was refused; the link then came back with no
 * restart of the first mate (`linkBack` rose, `caughtUp` did not), and the
 * stage only gained crewmates one by one as their tasks changed. Once the
 * link is back the window reads the board again and seats every crewmate.
 */

const CREW = 81;

const controlling = (contact: "in-reach" | "lost", linkBack?: number): ThisMac => ({
  role: "view",
  name: "Mac mini",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact,
  readOnly: null,
  heardAt: Date.now(),
  caughtUp: 1,
  ...(linkBack ? { linkBack } : {}),
});

const seated = async () => (await crewPlaneCounts()).reduce((sum, n) => sum + n, 0);

test("a window whose board read was refused seats the whole crew once its link comes back", async () => {
  await commands.emulateReducedMotion("reduce");
  const home = subscribed(await seededHome({ crew: CREW, waiting: 47 }));
  const bridge = fakeBridge(home);
  const board = home["inf:tasks:board"];
  if (!board || typeof board === "function") throw new Error("the seeded home answers its board");
  let carries = false;
  let refused = 0;
  bridge.answer("inf:devices:this-mac", controlling("lost"));
  bridge.answer("inf:tasks:board", () => {
    if (carries) return board;
    refused += 1;
    return Promise.reject(new Error("The other Mac is out of reach."));
  });
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => refused).toBeGreaterThan(0);
  expect(await seated()).toBe(0);

  carries = true;
  bridge.push("inf:devices:this-mac", controlling("in-reach", 1));
  await expect.poll(seated).toBe(CREW);
});
