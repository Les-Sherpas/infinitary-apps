import { expect, test } from "vitest";
import appFonts from "../../src/renderer/src/design/tokens/fonts.css?inline";
import { recordTemplate } from "../../src/renderer/src/plugins/builtin";
import script from "../../src/renderer/src/plugins/builtin/record/record.frame.js?raw";
import { frameStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";
import { inLanguage } from "../../src/shared/i18n/current";
import { textDirection } from "../../src/shared/i18n/languages";
import * as m from "../../src/shared/i18n/messages.generated";
import { wordedActivity } from "../../src/shared/i18n/wordedActivity";
import type { TaskDetail } from "../../src/shared/tasks";
import { presentTask } from "../../src/shared/taskWaiting";
import { seededHome } from "./freshHome";

/**
 * Every age in a task record's Activity reads on one line in every catalog
 * language, as it does in English, clear of its words, and every line's
 * words and the whole text a line opens to start at one edge. The defect it
 * guards: a column sized for English broke French `1 min` over two lines
 * and `maintenant` over three.
 *
 * The record is the frame program and stylesheet the app serves, worded in
 * each language as the window words it, showing a seeded core's own record
 * whose lines are one of each age: now, 59 minutes, 23 hours and 999 days,
 * the widest each form gets before the next. The frame's clock reads them
 * at `NOW`. Its typefaces are the app's own, served to this page.
 */

const NOW = Date.UTC(2026, 8, 16, 14, 30);
const MINUTE = 60_000;
/** When the seed writes each line (tests/helpers/browserHomes/record-activity-ages.ts). */
const TIMES = {
  filed: NOW - 999 * 1440 * MINUTE - 120 * MINUTE,
  checked: NOW - 23 * 60 * MINUTE - 30 * MINUTE,
  reported: NOW - 59 * MINUTE - 30_000,
  noted: NOW - 20_000,
};

type RecordWindow = Window & typeof globalThis & { inf: unknown };

/** Waits for `view` to lay out and paint twice, so a resize observer's change has landed. */
function painted(view: Window): Promise<void> {
  return new Promise((done) =>
    view.requestAnimationFrame(() => view.requestAnimationFrame(() => done())),
  );
}

/**
 * The record drawn as the window draws it in `tag`, on its Activity tab
 * with every line open; the frame's own bridge is played as the host.
 */
async function drawRecord(tag: string, detail: TaskDetail): Promise<Document> {
  const template = inLanguage(tag, () => recordTemplate(detail.id));
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:600px;height:900px;border:0";
  frame.srcdoc = `<!doctype html><html lang="${tag}" dir="${textDirection(tag)}" data-theme="light"><head><style>${frameStylesheet()}\n${appFonts}</style></head><body data-theme="light">${template.html}</body></html>`;
  const loaded = new Promise((done) => frame.addEventListener("load", done, { once: true }));
  document.body.replaceChildren(frame);
  await loaded;
  const view = frame.contentWindow as RecordWindow;
  const doc = frame.contentDocument as Document;
  view.Date.now = () => NOW;
  let publish: (value: TaskDetail) => void = () => {};
  view.inf = {
    state: { view: "activity" },
    onState: () => () => {},
    action: () => Promise.resolve(),
    subscribe(read: string, _args: unknown, onNext: (value: TaskDetail) => void) {
      if (read === "tasks.detail") publish = onNext;
      return { ready: Promise.resolve(), unsubscribe: () => Promise.resolve() };
    },
  };
  const program = doc.createElement("script");
  program.textContent = script;
  doc.body.append(program);
  publish(inLanguage(tag, () => presentTask(wordedActivity(detail), [])));
  for (const line of doc.querySelectorAll<HTMLDetailsElement>("details.event")) line.open = true;
  await painted(view);
  await doc.fonts.ready;
  await painted(view);
  return doc;
}

/** Each age's text, the lines it takes, whether it stays clear of its words, and where each text starts. */
function readAges(doc: Document, rtl: boolean) {
  const timeline = doc.querySelector('[data-record-section="timeline"]');
  if (!timeline) throw new Error("the record draws no Activity");
  const start = (box: DOMRect) => Math.round(rtl ? box.right : box.left);
  const ages = [...timeline.querySelectorAll("[data-record-age]")].map((age) => {
    const words = age.nextElementSibling;
    if (!words) throw new Error(`the age "${age.textContent}" has no words beside it`);
    // The age's own text, not its box: an overrun draws past the box.
    const ink = doc.createRange();
    ink.selectNodeContents(age);
    const inkBox = ink.getBoundingClientRect();
    const wordsBox = words.getBoundingClientRect();
    return {
      text: age.textContent ?? "",
      lines: new Set([...ink.getClientRects()].map((line) => Math.round(line.top))).size,
      clear: rtl ? inkBox.left >= wordsBox.right : inkBox.right <= wordsBox.left,
      start: start(wordsBox),
    };
  });
  const wholes = [...timeline.querySelectorAll(".whole")].map((whole) =>
    start(whole.getBoundingClientRect()),
  );
  return { ages, starts: new Set([...ages.map((age) => age.start), ...wholes]) };
}

test("every Activity age reads on one line in every catalog language, its words at one edge", async () => {
  const home = await seededHome(TIMES);
  const detailOf = home["inf:tasks:detail"];
  if (typeof detailOf !== "function") throw new Error("the seeded home answers its task's record");
  const detail = (await detailOf("record-activity-ages")) as TaskDetail;

  const read: Record<
    string,
    { forms: string[]; wrapped: string[]; touching: string[]; edges: number }
  > = {};
  const expected: typeof read = {};
  for (const tag of m.CATALOG_LANGUAGES) {
    const doc = await drawRecord(tag, detail);
    const { ages, starts } = readAges(doc, textDirection(tag) === "rtl");
    read[tag] = {
      forms: [...new Set(ages.map((age) => age.text))].sort(),
      wrapped: ages
        .filter((age) => age.lines !== 1)
        .map((age) => `${age.text}: ${age.lines} lines`),
      touching: ages.filter((age) => !age.clear).map((age) => age.text),
      edges: starts.size,
    };
    expected[tag] = {
      forms: inLanguage(tag, () => [
        m.recordAgeShortNow(),
        m.recordAgeShortMinutes({ minutes: "59" }),
        m.recordAgeShortHours({ hours: "23" }),
        m.recordAgeShortDays({ days: "999" }),
      ]).sort(),
      wrapped: [],
      touching: [],
      edges: 1,
    };
  }
  expect(read).toEqual(expected);
});
