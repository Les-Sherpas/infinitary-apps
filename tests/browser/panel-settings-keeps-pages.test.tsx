import type { PersonalExtensionView } from "@shared/personal/manifest";
import { frameMountUrl } from "@shared/plugins/frameDocument";
import { expect, test } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Outside request #2080: personal panels docked on both rails went blank and
 * loaded again after a trip to Settings, with their state, scroll place and
 * typed text gone, because Settings ended every panel frame. Settings now
 * folds the rails away instead: each frame keeps its element, its mount and
 * its document, the rail body keeps its scroll place, and while Settings is
 * open nothing on the rails takes Tab, F6 or the pointer, and Settings keeps
 * the whole width.
 */

function panel(id: string, title: string, x: "left" | "right"): PersonalExtensionView {
  return {
    id,
    source: "yours",
    by: null,
    title,
    placement: { x, y: "top" },
    order: 0,
    size: "content",
    present: true,
    ownPresence: false,
    moves: false,
    running: false,
    reads: [],
    sql: [],
    panel: null,
    frame: { version: "0123456789abcdef" },
    server: null,
    cardViews: [],
    cards: {},
    header: [],
    commands: [],
    error: null,
  };
}

const PANELS = [
  panel("reading-list", "Reading list", "left"),
  panel("standup", "Standup", "right"),
];
const IDS = PANELS.map((view) => view.id);

const frameOf = (id: string) =>
  document.querySelector<HTMLIFrameElement>(`[data-side-panel="${id}"] iframe[data-frame-mount]`);
const bodyOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-side-panel="${id}"] > [data-side-panel-body]`);
const inRail = () => document.activeElement?.closest("[data-rail]") ?? null;

/** What a panel page holds that a reload loses: a mark of its document and a typed word. */
async function markPage(frame: HTMLIFrameElement, mark: string): Promise<void> {
  await commands.evaluateInFrame(
    { title: frame.title },
    `(mark) => { window.__mark = mark; document.body.innerHTML = '<input id="t">'; document.getElementById('t').value = mark; }`,
    mark,
  );
}

async function readPage(frame: HTMLIFrameElement): Promise<{ mark: string; typed: string }> {
  return (await commands.evaluateInFrame(
    { title: frame.title },
    `() => ({ mark: String(window.__mark), typed: document.getElementById('t')?.value ?? '' })`,
  )) as { mark: string; typed: string };
}

test("Settings and back keeps every docked panel's frame, mount, page and scroll place", async () => {
  const home = subscribed(freshHome());
  const mountAnswer = home["inf:frames:mount"];
  if (typeof mountAnswer !== "function") throw new Error("the fresh home answers every mount");
  const bridge = fakeBridge({ ...home, "inf:plugins:personal:list": { extensions: PANELS } });
  let mounts = 0;
  bridge.answer("inf:frames:mount", (request) => {
    if (request.kind !== "panel" || request.panel.source === "builtin") return mountAnswer(request);
    mounts += 1;
    const mountId = `panel-${mounts}`;
    return { mountId, url: frameMountUrl(mountId) } as ReturnType<typeof mountAnswer>;
  });
  // No stand-in page here boots to answer the frame watchdog's pings, so the
  // main process holds its answer, which counts no tick against a frame
  // (frameController's `tick`); the watchdog would otherwise mount each
  // frame again a few seconds in, whatever Settings did.
  bridge.answer("inf:frames:alive", () => new Promise(() => {}));
  const unmounted: string[] = [];
  bridge.answer("inf:frames:unmount", (mountId) => {
    unmounted.push(String(mountId));
    return { ok: true };
  });
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => IDS.every((id) => frameOf(id)?.name)).toBe(true);
  // The dev build's StrictMode asks for each first mount twice and releases one at once.
  await new Promise((resolve) => setTimeout(resolve, 500));

  for (const [round, leave] of [
    ["escape", () => userEvent.keyboard("{Escape}")],
    ["back", () => userEvent.click(page.getByRole("button", { name: "Back", exact: true }))],
  ] as const) {
    const before = IDS.map((id) => {
      const frame = frameOf(id) as HTMLIFrameElement;
      // The page's height report stands tall enough for its rail body to scroll.
      frame.style.height = "2000px";
      return { id, frame, mountId: frame.getAttribute("data-frame-mount") };
    });
    for (const { id, frame } of before) await markPage(frame, `${round}:${id}`);
    for (const { id } of before) (bodyOf(id) as HTMLElement).scrollTop = 120;
    const scrolled = IDS.map((id) => bodyOf(id)?.scrollTop);
    expect(scrolled.every((top) => (top ?? 0) > 0)).toBe(true);
    const unmountedBefore = unmounted.length;

    await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
    await expect.poll(() => document.querySelector("[data-settings-column]")).not.toBeNull();
    // Settings keeps the whole width, and nothing on the rails is in reach.
    const stage = document.querySelector<HTMLElement>("[data-stage]") as HTMLElement;
    expect(stage.getBoundingClientRect().width).toBe(window.innerWidth);
    for (const rail of document.querySelectorAll<HTMLElement>("[data-rail]")) {
      expect(rail.inert).toBe(true);
      expect(getComputedStyle(rail).visibility).toBe("hidden");
    }
    // Escape leaves from where Settings put focus; Back is a press, so the keys go first.
    for (let press = 0; round === "back" && press < 12; press += 1) {
      await userEvent.keyboard("{Tab}");
      expect(inRail()).toBeNull();
    }
    for (let press = 0; round === "back" && press < 4; press += 1) {
      await userEvent.keyboard("{F6}");
      expect(inRail()).toBeNull();
    }

    await leave();
    await expect.poll(() => document.querySelector("[data-rail]:not([inert])")).not.toBeNull();
    for (const { id, frame, mountId } of before) {
      expect(frameOf(id)).toBe(frame);
      expect(frame.getAttribute("data-frame-mount")).toBe(mountId);
      expect(await readPage(frame)).toEqual({ mark: `${round}:${id}`, typed: `${round}:${id}` });
    }
    expect(IDS.map((id) => bodyOf(id)?.scrollTop)).toEqual(scrolled);
    expect(unmounted.slice(unmountedBefore)).toEqual([]);
  }
}, 60_000);
