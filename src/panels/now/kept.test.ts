import { describe, expect, it } from "vitest";
import { NO_PLACE, tasksPlaceOf, tasksPlaceValue } from "./kept";

/**
 * The approved plan for less memory at rest (part "panels-let-go"):
 * reopening the Tasks panel after its page was let go keeps what a person
 * saw - its open groups, its search and words, the pressed tag and the
 * list's stop.
 */
describe("the Tasks panel's kept place", () => {
  it("comes back as it was kept", () => {
    const place = {
      expanded: ["landed" as const, "earlier" as const],
      searching: true,
      query: "footer",
      tag: "tag-6f1c2a0e-1f0a-4d0b-9a55-1b2c3d4e5f60",
      stop: "row:task-1",
    };
    expect(tasksPlaceOf(JSON.parse(JSON.stringify(tasksPlaceValue(place))))).toEqual(place);
  });

  it("starts a fresh page from nothing kept, or from a value it cannot read", () => {
    expect(tasksPlaceOf(null)).toEqual(NO_PLACE);
    expect(tasksPlaceOf("row:task-1")).toEqual(NO_PLACE);
    expect(tasksPlaceOf([1, 2])).toEqual(NO_PLACE);
  });

  it("keeps only groups the panel has, and a search's first 500 characters", () => {
    const place = tasksPlaceOf({
      expanded: ["landed", "nowhere", 3],
      searching: "yes",
      query: "q".repeat(600),
      tag: 7,
      stop: "s".repeat(201),
    });
    expect(place).toEqual({
      expanded: ["landed"],
      searching: false,
      query: "q".repeat(500),
      tag: null,
      stop: null,
    });
  });
});
