import { describe, expect, it } from "vitest";
import { ROUTE_REFUSAL_STEP, routeRefusalArgsFor } from "./routeRefusalArgs";

/**
 * Intent: Set up there reads the route refusal, and a home from before the
 * change, whose options are closed, must still take the request.
 */
const ASKED = ["kun@b.test", { password: "x", route: true }];

describe("a setup asks for the route step only of a home that lists it", () => {
  it("keeps the option for a home with the change", () => {
    expect(routeRefusalArgsFor("inf:devices:home-at", ASKED, [ROUTE_REFUSAL_STEP])).toBe(ASKED);
  });

  it("drops the option for an older home", () => {
    expect(routeRefusalArgsFor("inf:devices:home-at", ASKED, [])).toEqual([
      "kun@b.test",
      { password: "x" },
    ]);
    expect(routeRefusalArgsFor("inf:devices:home-at", ASKED, null)).toEqual([
      "kun@b.test",
      { password: "x" },
    ]);
  });

  it("leaves every other request as it is", () => {
    expect(routeRefusalArgsFor("inf:devices:link-at", ASKED, [])).toBe(ASKED);
  });
});
