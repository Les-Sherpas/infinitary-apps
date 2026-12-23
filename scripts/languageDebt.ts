export type Ledger = Record<string, readonly string[]>;

/** One entry covers one occurrence. Distinct blanks in a message and repeated calls count separately. */
export function languageDebt(entries: Ledger) {
  const remaining = Object.entries(entries).flatMap(([owner, sites]) =>
    sites.map((site) => ({ owner, site })),
  );
  const problems: string[] = [];
  return {
    report(site: string, line: number, fix: string) {
      const index = remaining.findIndex((entry) => entry.site === site);
      if (index < 0) problems.push(`${site} (line ${line}): ${fix}`);
      else remaining.splice(index, 1);
    },
    finish() {
      for (const { owner, site } of remaining)
        problems.push(`${site}: remove the unused language debt entry (${owner})`);
      return problems;
    },
  };
}

export function additions(base: Ledger, now: Ledger) {
  const problems: string[] = [];
  for (const [owner, sites] of Object.entries(now)) {
    if (!owner.trim()) problems.push("Language findings need an owner");
    const allowed = [...(base[owner] ?? [])];
    for (const site of sites) {
      const index = allowed.indexOf(site);
      if (index < 0)
        problems.push(`${owner}: ${site} is new; fix it rather than growing the language ledger`);
      else allowed.splice(index, 1);
    }
  }
  return problems;
}

export const screenPlatforms = ["mac", "linux", "windows"] as const;
export type ScreenPlatform = (typeof screenPlatforms)[number];
export type ScreenGroups = Record<
  string,
  { platform?: ScreenPlatform; on: string[]; issues: string[] }[]
>;

/** A seeded home's first screen is named for its seed, tests/helpers/browserHomes/<name>.ts, which is named for its test file. */
export const seededFirstScreen = (seed: string) => `home/${seed}`;

/**
 * Whether the base drew a swept screen, such as "pl home/card-place", given the seeds it holds. Only a
 * seed says a screen is new; every other sweep's screen keeps the rule that its findings only shrink.
 */
export function drawnBefore(seeds: ReadonlySet<string>) {
  return (screen: string) => {
    const seed = /^\S+ home\/(.+)$/.exec(screen)?.[1];
    return seed === undefined || seeds.has(seed);
  };
}

/**
 * Screen findings the branch adds against its base on one platform. A screen the base never drew,
 * such as a new seeded home's first screen, may list any number of findings its owner already holds
 * in its language on that platform, since fixing the owner's fault fixes it there too; a kind its
 * owner does not hold is growth. Every screen the base drew keeps `additions`' rule.
 */
export function screenAdditions(
  base: ScreenGroups,
  now: ScreenGroups,
  platform: ScreenPlatform,
  drawnBefore: (screen: string) => boolean,
) {
  const kind = (owner: string, screen: string, issue: string) =>
    JSON.stringify([owner, screen.split(" ")[0], issue]);
  const held = new Set<string>();
  for (const [owner, entries] of Object.entries(base))
    for (const { on, issues } of onPlatform(entries, platform))
      for (const screen of on) for (const issue of issues) held.add(kind(owner, screen, issue));
  const problems: string[] = [];
  const seen: ScreenGroups = {};
  for (const [owner, entries] of Object.entries(now)) {
    seen[owner] = entries.map((entry) => ({ ...entry, on: entry.on.filter(drawnBefore) }));
    for (const { on, issues } of onPlatform(entries, platform))
      for (const screen of on.filter((screen) => !drawnBefore(screen)))
        for (const issue of new Set(issues))
          if (!held.has(kind(owner, screen, issue)))
            problems.push(
              `${owner}: ${screen}: ${issue} is new to ${owner} in this language; fix it rather than growing the language ledger`,
            );
  }
  return [...additions(screenLedger(base, platform), screenLedger(seen, platform)), ...problems];
}

function onPlatform(entries: ScreenGroups[string], platform: ScreenPlatform) {
  return entries.filter((entry) => !entry.platform || entry.platform === platform);
}

/** Identical layouts share the listing, not their allowance: a fix on one screen cannot pay for a fault on another. */
export function screenLedger(
  groups: ScreenGroups,
  platform: ScreenPlatform,
  visited?: ReadonlySet<string>,
): Ledger {
  return Object.fromEntries(
    Object.entries(groups).map(([owner, entries]) => [
      owner,
      onPlatform(entries, platform).flatMap(({ on, issues }) =>
        on
          .filter((screen) => !visited || visited.has(screen))
          .flatMap((screen) => issues.map((issue) => `${screen}: ${issue}`)),
      ),
    ]),
  );
}
