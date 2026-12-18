import type { Page } from "@playwright/test";

/**
 * Where the stage paints each crewmate and program mark it shows now: the
 * point its name's anchor follows, on which a glyph's own press target
 * centres. A crewmate's label stands above that point and is as wide as its
 * words, so a label's box is no measure of where its crewmate is
 * (docs/crew-orbits.md, "Crew labels").
 */
export function crewGlyphs(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("[data-crew-model-name], [data-crew-mark]")].flatMap((target) => {
      const anchor = target.parentElement;
      if (!anchor || target.getClientRects().length === 0) return [];
      const { x, y } = anchor.getBoundingClientRect();
      const crewmate = target.getAttribute("data-crew-model-name");
      return [
        {
          id: crewmate ?? target.getAttribute("data-crew-mark") ?? "",
          mark: crewmate === null,
          x,
          y,
        },
      ];
    }),
  );
}

/**
 * The point of the camera's room, on the bare stage, farthest from every
 * crewmate, and the crewmates' places it was chosen from.
 */
export async function farthestBareStage(page: Page) {
  const crew = await crewGlyphs(page);
  return page.evaluate((crew) => {
    const scene = document.querySelector("[data-crew-scene]");
    const inset = (side: string) =>
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(`--crew-outline-${side}`),
      );
    let point: { x: number; y: number; room: number } | null = null;
    for (let y = inset("top") + 4; y < innerHeight - inset("bottom"); y += 8) {
      for (let x = inset("left") + 4; x < innerWidth - inset("right"); x += 8) {
        const at = document.elementFromPoint(x, y);
        if (!scene || !at || !(at.contains(scene) || at.matches("[data-crew-layer]"))) continue;
        const room = Math.min(...crew.map((c) => Math.hypot(c.x - x, c.y - y)));
        if (!point || room > point.room) point = { x, y, room };
      }
    }
    return { point, crew: crew.map(({ x, y }) => ({ x, y })) };
  }, crew);
}
