import { expect, test } from "vitest";
import { scratchDir } from "../helpers/scratchDirs";
import { shareAddresses, startShareServers } from "./server";

/**
 * INF-16006's goal: two working copies can run the shared page browser tests at once. Each run's servers start on
 * ports of their own, and what a card sends to one run's collector reaches only that run.
 */
test("two runs' servers start side by side, each collecting only what reaches its own collector", async () => {
  const first = await startShareServers(scratchDir("share-page-bundle-"));
  try {
    const second = await startShareServers(scratchDir("share-page-bundle-"));
    try {
      await fetch(`${shareAddresses(first.ports).collector}/first`);
      await fetch(`${shareAddresses(second.ports).collector}/second`);
      expect(first.hits.filter((hit) => hit.kind === "http")).toEqual([
        { kind: "http", what: "GET /first" },
      ]);
      expect(second.hits.filter((hit) => hit.kind === "http")).toEqual([
        { kind: "http", what: "GET /second" },
      ]);
    } finally {
      await second.close();
    }
  } finally {
    await first.close();
  }
});
