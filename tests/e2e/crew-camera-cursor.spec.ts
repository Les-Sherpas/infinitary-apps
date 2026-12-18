import { expect, type Page, test } from "@playwright/test";
import { clusterFixture } from "./clusterFixture";
import { crewInspecting, nextFrame } from "./crew";
import { farthestBareStage } from "./crewStage";
import { launchApp } from "./launch";
import { leaveWindow, type Point, settled } from "./layout";

/** The cursor the window shows at `at`, as the element there computes it. */
function cursorAt(page: Page, at: Point) {
  return page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    return element ? getComputedStyle(element).cursor : null;
  }, at);
}

// The captain's fix for the hand shown on every empty spot (INF-10031, "Start
// the fix: arrow at rest, hand only while dragging"): the bare stage keeps the
// arrow at rest and shows the closed hand only while a press drags the scene.
test("the bare stage keeps the arrow at rest and shows the closed hand only while dragging", async () => {
  const app = await launchApp({ userDataDir: clusterFixture([6]), withMockProvider: true });
  try {
    const { page } = app;
    const dragging = page.locator("html[data-crew-dragging]");
    // A crewmate passing under the press would open its record instead, so the
    // stage stands still, as reduced motion holds it.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { point } = await settled(page, () => farthestBareStage(page));
    if (!point) throw new Error("The window shows no bare stage");
    const rest = { x: point.x, y: point.y };
    await page.mouse.move(rest.x, rest.y);
    await nextFrame(page);
    expect(await crewInspecting(page), "The chosen bare stage is on a crewmate").toBeNull();
    expect(await cursorAt(page, rest)).toBe("auto");

    // The farthest bare stage can lie at either side's window edge, so the drag
    // heads toward the middle and ends inside the window.
    const inward = rest.x < (await page.evaluate(() => innerWidth)) / 2 ? 40 : -40;
    await page.mouse.down();
    const moved = { x: rest.x + inward, y: rest.y };
    await page.mouse.move(moved.x, moved.y, { steps: 10 });
    await expect(dragging).toHaveCount(1);
    expect(await cursorAt(page, moved)).toBe("grabbing");
    await page.mouse.up();
    await expect(dragging).toHaveCount(0);
    expect(await cursorAt(page, moved)).toBe("auto");

    await page.mouse.down();
    await page.mouse.move(rest.x, rest.y, { steps: 10 });
    await expect(dragging).toHaveCount(1);
    await leaveWindow(app.app, page, { x: -4, y: rest.y });
    await expect(dragging).toHaveCount(0);
    await page.mouse.up();
  } finally {
    await app.close();
  }
});
