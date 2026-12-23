import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody, showCard, stageAtRest } from "./stack";
import { openWindow } from "./window";

/**
 * INF-467 direction B, and INF-706's approved table (the captain: "a table
 * format may work better, and before/after would be in the table header"):
 * real release-note pictures, two per state, stay whole; each view's caption
 * sits above its table, Before and After head their own columns, matching
 * pictures share a row, and a new view's table is headed New. A story saved
 * before the table keeps its old drawing. Publication itself is owned by
 * forge-signin.spec.ts; this owns the layout.
 *
 * INF-16998's approved plan (the captain: "the new mode should be the
 * default, ... a split view where we only show like one image, ... the left
 * half is before, the right half is after", and "each before/after comparison
 * needs to have an easy toggle between this new mode vs the side by side
 * view"): each changed view's pair opens as one picture split by a line that
 * follows a hover and stays where the pointer left it, moves by keys and a
 * sideways finger, opens the viewer on After at a still press, and flips to
 * side by side on its own.
 */

const TABLE = "fix(cards): compare each view in one place";
const LEGACY = "fix(cards): compare each view in one place, as saved before the table";
const CAPTION = "The reply view in two themes";
const NEW_CAPTION = "The choice keys in two themes";
const FIGURE = "The reply view, marked as one pair";
const VIEWS = [
  {
    caption: CAPTION,
    before: ["action-reply-line-dark", "action-reply-line-light"],
    after: ["anything-else-box-dark", "anything-else-box-light"],
  },
  {
    caption: NEW_CAPTION,
    before: [],
    after: ["card-choice-keys-dark", "card-choice-keys-light"],
    fresh: true,
  },
];

async function showDrawnCard(title: string): Promise<void> {
  await showCard(title);
  await bodyDrawn(title);
  await stageAtRest();
}

/** Returns once every picture in the card's body has decoded, so each holds its whole size. */
async function picturesDecoded(title: string): Promise<number> {
  return inCardBody(title, async () => {
    const images = [...document.images];
    await Promise.all(images.map((image) => image.decode()));
    if (!images.every((image) => image.naturalWidth > 0)) throw new Error("A picture is empty");
    return images.length;
  });
}

test("a saved story pairs the states of each view and preserves the old drawing", async () => {
  const bridge = fakeBridge(
    await seededHome({ legacy: LEGACY, table: TABLE, figure: FIGURE, views: VIEWS }),
  );
  bridge.answer("inf:cards:seen-update", { ok: true });
  bridge.answer("inf:keyboard:offer", { ok: true });
  await page.viewport(1280, 1800);
  await openWindow(bridge);

  // Section: the story saved before the table keeps its drawing, each
  // view's states one above the other.
  await showDrawnCard(LEGACY);
  expect(await picturesDecoded(LEGACY)).toBe(6);
  const [before, after] = await inCardBody(LEGACY, () =>
    [...document.images].map((image) => {
      const box = image.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom };
    }),
  );
  if (!before || !after) throw new Error("Missing comparison pictures");
  expect(before.bottom).toBeLessThanOrEqual(after.top);

  // Section: the slider is the default. The changed view's two pairs each
  // draw as one picture split by a line at the middle, under their own
  // header with Before, the switch in the middle and After; the table's own
  // header would only repeat them. The new view keeps its table.
  await showDrawnCard(TABLE);
  expect(await picturesDecoded(TABLE)).toBe(6);
  const BODY = `${TABLE} body`;
  const STAGE = (pair: number) => `.inf-compare-stage >> nth=${pair}`;
  const SWITCH = (pair: number, to: "slider" | "side") =>
    `.inf-compare >> nth=${pair} >> [data-inf-compare-to="${to}"]`;
  const pairs = () =>
    inCardBody(TABLE, () =>
      [...document.querySelectorAll<HTMLElement>(".inf-compare")].map((block) => {
        const stage = block.querySelector<HTMLElement>(".inf-compare-stage");
        const box = (element: Element | null | undefined) => {
          const rect = element?.getBoundingClientRect();
          return rect && rect.width > 0
            ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
            : null;
        };
        const switcher = block.querySelector(".inf-compare-switch");
        const head = block.querySelector(".inf-compare-head");
        return {
          mode: block.getAttribute("data-inf-compare-mode"),
          labels: [...block.querySelectorAll("[data-inf-compare-label]")].map((label) => ({
            word: label.getAttribute("data-inf-word"),
            box: box(label),
          })),
          switch: [...block.querySelectorAll("[data-inf-compare-to]")].map((button) => ({
            word: button.getAttribute("data-inf-word"),
            checked: button.getAttribute("aria-checked"),
            focused: document.activeElement === button,
          })),
          switchBox: box(switcher),
          headBox: box(head),
          stage: stage && {
            role: stage.getAttribute("role"),
            now: Number(stage.getAttribute("aria-valuenow")),
            text: stage.getAttribute("aria-valuetext"),
            box: box(stage),
            touch: getComputedStyle(stage).touchAction,
          },
          pictures: [...block.querySelectorAll("img")].map((image) => ({
            alt: image.alt,
            natural: { w: image.naturalWidth, h: image.naturalHeight },
            box: box(image),
          })),
          ends: [...block.querySelectorAll<HTMLElement>(".inf-compare-ends")].map((note) =>
            note.hidden ? null : { word: note.getAttribute("data-inf-word"), box: box(note) },
          ),
        };
      }),
    );
  const viewerCount = () =>
    document.querySelector("[data-picture-viewer] [data-picture-count]")?.textContent ?? null;
  const lineAt = async (pair: number) => (await pairs())[pair]?.stage?.now;

  const opened = await pairs();
  expect(opened.map((pair) => pair.mode)).toEqual(["slider", "slider"]);
  for (const pair of opened) {
    expect(pair.labels.map((label) => label.word)).toEqual(["Before", "After"]);
    expect(pair.switch).toEqual([
      { word: "Slider", checked: "true", focused: false },
      { word: "Side by side", checked: "false", focused: false },
    ]);
    expect(pair.stage).toMatchObject({ role: "slider", now: 50, text: "Before 50%, After 50%" });
    // An up-down finger scrolls the card; only a sideways one moves the line (INF-13060).
    expect(pair.stage?.touch).toBe("pan-y");
    const [beforeLabel, afterLabel] = pair.labels;
    if (!pair.switchBox || !pair.headBox || !beforeLabel?.box || !afterLabel?.box) {
      throw new Error("A pair's header is not drawn");
    }
    const middle = (side: { left: number; right: number }) => (side.left + side.right) / 2;
    expect(Math.abs(middle(pair.switchBox) - middle(pair.headBox))).toBeLessThan(1);
    expect(beforeLabel.box.right).toBeLessThanOrEqual(pair.switchBox.left);
    expect(pair.switchBox.right).toBeLessThanOrEqual(afterLabel.box.left);
  }
  expect(
    await inCardBody(TABLE, () =>
      [...document.querySelectorAll("table")].map((table) => table.tHead?.hidden ?? null),
    ),
  ).toEqual([true, false]);

  // Section: sizes. The reply line is shorter than the answer box: both are
  // drawn at one scale from the stage's top-left corner, no taller than
  // 480 px, and a note marks where the shorter Before ends.
  const [first] = opened;
  if (!first?.stage?.box) throw new Error("The first pair has no stage");
  const stageBox = first.stage.box;
  const scales = first.pictures.map((picture) => {
    if (!picture.box) throw new Error(`${picture.alt} is not drawn`);
    expect(picture.box.left).toBeCloseTo(stageBox.left, 0);
    expect(picture.box.top).toBeCloseTo(stageBox.top, 0);
    return (picture.box.right - picture.box.left) / picture.natural.w;
  });
  expect(scales).toHaveLength(2);
  expect(scales[0]).toBeCloseTo(scales[1] ?? 0, 2);
  expect(stageBox.bottom - stageBox.top).toBeLessThanOrEqual(480);
  const [beforeShown] = first.pictures;
  expect(first.ends[1]).toBeNull();
  expect(first.ends[0]?.word).toBe("Before ends here");
  // The note starts just below the last row of Before's pixels.
  const endsTop = first.ends[0]?.box?.top ?? 0;
  const beforeBottom = beforeShown?.box?.bottom ?? 0;
  expect(endsTop).toBeGreaterThanOrEqual(beforeBottom);
  expect(endsTop - beforeBottom).toBeLessThan(8);

  // Section: a hover moves the line with no press, and it stays where the
  // pointer leaves it.
  await commands.mousePathInFrame(BODY, STAGE(0), [
    { x: 0.5, y: 0.5 },
    { x: 0.3, y: 0.5 },
    { x: 0.2, y: 0.5 },
  ]);
  await expect.poll(() => lineAt(0)).toBe(20);
  await commands.mousePathInFrame(BODY, STAGE(0), [
    { x: 0.2, y: -0.4 },
    { x: 0.9, y: -0.4 },
  ]);
  await new Promise((done) => setTimeout(done, 300));
  expect((await pairs())[0]?.stage).toMatchObject({ now: 20, text: "Before 20%, After 80%" });
  expect(await lineAt(1)).toBe(50);

  // Section: a press that moves the line is no click; a still click opens
  // the viewer on After, with Before one arrow away.
  await commands.mousePathInFrame(
    BODY,
    STAGE(0),
    [
      { x: 0.5, y: 0.5 },
      { x: 0.6, y: 0.5 },
      { x: 0.8, y: 0.5 },
    ],
    true,
  );
  await expect.poll(() => lineAt(0)).toBe(80);
  await new Promise((done) => setTimeout(done, 300));
  expect(viewerCount()).toBeNull();
  await commands.clickInFrame(BODY, STAGE(0), { x: 0.5, y: 0.5 });
  await expect.poll(viewerCount).toBe("2 / 6 · After");
  await userEvent.keyboard("{ArrowLeft}");
  await expect.poll(viewerCount).toBe("1 / 6 · Before");
  await userEvent.keyboard("{Escape}");
  await expect.poll(viewerCount).toBeNull();

  // Section: keys. The stage is one Tab stop: arrows move 10%, Shift and an
  // arrow 2%, Home shows all After, End all Before, Enter opens After.
  await inCardBody(TABLE, () =>
    document.querySelectorAll<HTMLElement>(".inf-compare-stage")[0]?.focus(),
  );
  await userEvent.keyboard("{Home}");
  await expect.poll(async () => (await pairs())[0]?.stage?.text).toBe("Before 0%, After 100%");
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(() => lineAt(0)).toBe(10);
  await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
  await expect.poll(() => lineAt(0)).toBe(12);
  await userEvent.keyboard("{End}");
  await expect.poll(() => lineAt(0)).toBe(100);
  await userEvent.keyboard("{ArrowLeft}");
  await expect.poll(() => lineAt(0)).toBe(90);
  await userEvent.keyboard("{Enter}");
  await expect.poll(viewerCount).toBe("2 / 6 · After");
  await userEvent.keyboard("{Escape}");
  await expect.poll(viewerCount).toBeNull();

  // Section: a sideways finger moves the line; an up-down one leaves it.
  // The mouse rests beside the card first: once the page scrolls, the browser moves a hover to
  // whatever comes under a mouse resting on the card, so a resting mouse there would move the line.
  await commands.mousePathInFrame(BODY, STAGE(1), [{ x: -0.2, y: 0.5 }]);
  await commands.touchPathInFrame(BODY, STAGE(1), [
    { x: 0.5, y: 0.5 },
    { x: 0.55, y: 0.5 },
    { x: 0.65, y: 0.5 },
    { x: 0.75, y: 0.5 },
  ]);
  await expect.poll(() => lineAt(1)).toBe(75);
  await commands.touchPathInFrame(BODY, STAGE(1), [
    { x: 0.3, y: 0.7 },
    { x: 0.3, y: 0.5 },
    { x: 0.3, y: 0.3 },
  ]);
  await new Promise((done) => setTimeout(done, 300));
  expect(await lineAt(1)).toBe(75);
  expect(viewerCount()).toBeNull();
  // A still tap opens the viewer on After, as a still click does.
  await commands.touchPathInFrame(BODY, STAGE(1), [{ x: 0.4, y: 0.5 }]);
  await expect.poll(viewerCount).toBe("4 / 6 · After");
  expect(await lineAt(1)).toBe(75);
  await userEvent.keyboard("{Escape}");
  await expect.poll(viewerCount).toBeNull();

  // Section: each pair's own switch. Side by side flips only that pair and
  // stays where it was; the arrows flip it back with focus on the new mode.
  const switchBefore = (await pairs())[0]?.switchBox;
  await commands.clickInFrame(BODY, SWITCH(0, "side"), { x: 0.5, y: 0.5 });
  await expect
    .poll(async () => (await pairs()).map((pair) => pair.mode))
    .toEqual(["side", "slider"]);
  const flipped = (await pairs())[0];
  expect(flipped?.switchBox).toEqual(switchBefore);
  expect(flipped?.switch.map((button) => [button.checked, button.focused])).toEqual([
    ["false", false],
    ["true", true],
  ]);
  await userEvent.keyboard("{ArrowLeft}");
  await expect.poll(async () => (await pairs())[0]?.mode).toBe("slider");
  expect((await pairs())[0]?.switch.map((button) => button.focused)).toEqual([true, false]);
  await userEvent.keyboard("{ArrowRight}");
  await expect.poll(async () => (await pairs())[0]?.mode).toBe("side");
  await commands.clickInFrame(BODY, SWITCH(1, "side"), { x: 0.5, y: 0.5 });
  await expect.poll(async () => (await pairs()).map((pair) => pair.mode)).toEqual(["side", "side"]);

  // Section: side by side is the INF-706 table look. Each view: its caption,
  // then its pairs, each picture under its own label, Before left of After.
  const sideBySide = await pairs();
  const caption = await inCardBody(
    TABLE,
    (text) => {
      const element = [...document.querySelectorAll("body *")]
        .filter((node) => node.textContent?.trim() === text)
        .at(-1);
      return element?.getBoundingClientRect().bottom ?? null;
    },
    CAPTION,
  );
  if (caption === null) throw new Error("The changed view has no caption");
  for (const pair of sideBySide) {
    const [before, after] = pair.pictures;
    const [beforeLabel] = pair.labels;
    if (!before?.box || !after?.box || !beforeLabel?.box || !pair.headBox) {
      throw new Error("A side-by-side pair is not drawn");
    }
    expect(caption).toBeLessThanOrEqual(pair.headBox.top);
    expect(pair.headBox.bottom).toBeLessThanOrEqual(before.box.top);
    expect(before.box.top).toBe(after.box.top);
    expect(before.box.right).toBeLessThanOrEqual(after.box.left);
    expect(before.box.left).toBeGreaterThanOrEqual(beforeLabel.box.left - 1);
  }
  const fresh = await inCardBody(
    TABLE,
    (text) => {
      const table = document.querySelectorAll("table")[1];
      const caption = [...document.querySelectorAll("body *")]
        .filter((node) => node.textContent?.trim() === text)
        .at(-1);
      return {
        headers: [...(table?.querySelectorAll("th") ?? [])].map((header) => header.textContent),
        captionBottom: caption?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY,
        headerTop: table?.querySelector("th")?.getBoundingClientRect().top ?? 0,
        rows: [...(table?.querySelectorAll("tr") ?? [])]
          .filter((row) => row.querySelector("td"))
          .map((row) => row.querySelectorAll("img").length),
      };
    },
    NEW_CAPTION,
  );
  expect(fresh.headers).toEqual(["New"]);
  expect(fresh.captionBottom).toBeLessThanOrEqual(fresh.headerTop);
  expect(fresh.rows).toEqual([2]);

  // Section: a card that marks two pictures as one pair draws them the same
  // way, its words from the catalog and its caption kept below.
  await showDrawnCard(FIGURE);
  expect(await picturesDecoded(FIGURE)).toBe(2);
  const figure = await inCardBody(FIGURE, () => {
    const block = document.querySelector(".inf-compare");
    const stage = block?.querySelector(".inf-compare-stage");
    return {
      mode: block?.getAttribute("data-inf-compare-mode"),
      labels: [...(block?.querySelectorAll("[data-inf-compare-label]") ?? [])].map((label) =>
        label.getAttribute("data-inf-word"),
      ),
      name: stage?.getAttribute("aria-label"),
      captionAfter: block?.nextElementSibling?.localName,
    };
  });
  expect(figure).toEqual({
    mode: "slider",
    labels: ["Before", "After"],
    name: `${CAPTION}: Before and After`,
    captionAfter: "figcaption",
  });
  // The line's own keys stay in the card; only the lone Shift reached the window's keys.
  expect(bridge.requests("inf:keyboard:offer").map((request) => request[0].key)).toEqual(["Shift"]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
