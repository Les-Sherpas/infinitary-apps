import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { baseRef } from "./check-changed.ts";
import {
  additions,
  drawnBefore,
  type Ledger,
  type ScreenGroups,
  screenAdditions,
  screenPlatforms,
} from "./languageDebt.ts";

const path = "scripts/languageSites.json";
const seedFolder = "tests/helpers/browserHomes";
const sites: { turns: Ledger; fills: Ledger; screens: ScreenGroups } = JSON.parse(
  readFileSync(path, "utf8"),
);

export const { turns, fills } = sites;

/** A new branch must not restore an old exception, even if it removes another. */
export function growthProblems() {
  const base = process.env.CHANGE_BASE || baseRef();
  const git = (args: string[]) => execFileSync("git", args, { encoding: "utf8" });
  if (!git(["ls-tree", base, "--", path]).trim()) return [];
  const before: typeof sites = JSON.parse(git(["show", `${base}:${path}`]));
  const seeds = new Set(
    git(["ls-tree", "--name-only", base, "--", `${seedFolder}/`])
      .split("\n")
      .filter(Boolean)
      .map((seed) => basename(seed, ".ts")),
  );
  return [
    ...additions(before.turns, turns),
    ...additions(before.fills, fills),
    // Compare each platform separately so widening an exception to every runner is growth.
    ...screenPlatforms.flatMap((platform) =>
      screenAdditions(before.screens, sites.screens, platform, drawnBefore(seeds)).map(
        (issue) => `${platform}: ${issue}`,
      ),
    ),
  ];
}
