import { describe, expect, it } from "vitest";
import {
  BUILT_IN_THEME_IDS,
  BUILT_IN_THEMES,
  contrast,
  type ThemeSeed,
  workOutTheme,
} from "./colorThemes";

// Rule (docs/themes.md, "Words on the accent"): words on an accent-filled
// control read at least 4.5:1 against its fill, and a primary button under the
// pointer fills with --accent-hover. So for any six colors a person can save
// as a theme, whenever --on-accent reads at least 4.5:1 on the resting
// --accent, it reads at least 4.5:1 on --accent-hover too.
// Each case is six seeded colors: any #rrggbb, an edge of the range (black,
// white, greys, the Light/Dark boundary near 0.6 lightness), or a built-in
// theme's own color, so the backgrounds cover both bases and the words on the
// accent come out as the theme's background, white and Dark's void.

const SEED = 0x14872;
const CASES = 3000;
const FLOOR = 4.5;

/** A small seeded generator (mulberry32), so every run tries the same cases. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const EDGES = [
  "#000000",
  "#ffffff",
  "#808080",
  "#8a8a8a",
  "#7f7f7f",
  "#05070d",
  "#eef1f7",
  "#0e8fd0",
  "#7fdcff",
];
const BUILT_IN_COLORS = BUILT_IN_THEME_IDS.flatMap((id) => Object.values(BUILT_IN_THEMES[id].seed));

function color(next: () => number): string {
  const roll = next();
  if (roll < 0.15) return EDGES[Math.floor(next() * EDGES.length)] as string;
  if (roll < 0.35) return BUILT_IN_COLORS[Math.floor(next() * BUILT_IN_COLORS.length)] as string;
  return `#${Math.floor(next() * 0x1000000)
    .toString(16)
    .padStart(6, "0")}`;
}

describe("words on a hovered accent fill, in any theme", () => {
  it(`hold 4.5:1 wherever they hold it at rest, over ${CASES} seeded themes`, () => {
    const next = random(SEED);
    let held = 0;
    for (let i = 0; i < CASES; i++) {
      const seed: ThemeSeed = {
        background: color(next),
        text: color(next),
        accent: color(next),
        hot: color(next),
        danger: color(next),
        captain: color(next),
      };
      const t = workOutTheme(seed).tokens;
      const words = t["--on-accent"] as string;
      if (contrast(words, t["--accent"] as string) < FLOOR) continue;
      held += 1;
      expect(
        contrast(words, t["--accent-hover"] as string),
        JSON.stringify(seed),
      ).toBeGreaterThanOrEqual(FLOOR);
    }
    // Most seeded themes reach the floor at rest, so the rule is tried on them, not skipped.
    expect(held).toBeGreaterThan(CASES / 2);
  });
});
