import { describe, expect, it } from "vitest";
import {
  projectPanelShownId,
  projectPanelSlice,
  projectRunbookPanelShownId,
  projectRunbookPanelSlice,
} from "./projectPanels";

describe("project panels' shown ids", () => {
  // INF-14675's approved plan, part 2: a project panel's id on the rails never clashes with any
  // other panel's, whether it is a standalone folder or a panel a runbook lists, in one repository
  // or two, however their names split at hyphens (review finding shown-id-clash).
  it("gives every place in two repositories its own id, for every name up to three words", () => {
    const words = ["release", "deploys", "a", "b"];
    const names: string[] = [];
    for (const one of words) {
      names.push(one);
      for (const two of words) {
        names.push(`${one}-${two}`);
        for (const three of words) names.push(`${one}-${two}-${three}`);
      }
    }
    const places: { id: string | undefined; slice: string }[] = [];
    for (const repoId of ["harbour", "lighthouse"])
      for (const folder of names) {
        places.push({
          id: projectPanelShownId(repoId, folder),
          slice: projectPanelSlice(repoId, folder),
        });
        for (const panel of [...names, "panels/deploys", "board/"])
          places.push({
            id: projectRunbookPanelShownId(repoId, folder, panel),
            slice: projectRunbookPanelSlice(repoId, folder, panel),
          });
      }
    const named = places.filter((place) => place.id !== undefined);
    // Each place's slice is its own; the bound is every pair among them.
    expect(new Set(named.map((place) => place.slice)).size).toBe(named.length);
    const byId = new Map<string, string>();
    for (const place of named) {
      const other = byId.get(place.id as string);
      expect(other, `${place.slice} and ${other} share ${place.id}`).toBeUndefined();
      byId.set(place.id as string, place.slice);
    }
    expect(named.length).toBeGreaterThan(4000);
  });
});
