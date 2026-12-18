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
 * Every kind on a task record's Cards tab (Decision, Note) reads on one line
 * in every catalog language, as it does in English, clear of its card's
 * title, and every line's title starts at one edge. The defect it guards: a
 * column sized for English ran German `Entscheidung` into the title and
 * broke Vietnamese `Quyết định` over two lines.
 *
 * The record is the frame program and stylesheet the app serves, worded in
 * each language as the window words it, showing a seeded core's own record
 * of a task that showed one card of each kind. Its typefaces are the app's
 * own, served to this page.
 */

type RecordWindow = Window & typeof globalThis & { inf: unknown };

/** Waits for `view` to lay out and paint twice. */
function painted(view: Window): Promise<void> {
  return new Promise((done) =>
    view.requestAnimationFrame(() => view.requestAnimationFrame(() => done())),
  );
}

/**
 * The record drawn as the window draws it in `tag`, on its Cards tab; the
 * frame's own bridge is played as the host, which words and presents the
 * record as the window's `tasks.detail` read does.
 */
async function drawCards(tag: string, detail: TaskDetail): Promise<Document> {
  const template = inLanguage(tag, () => recordTemplate(detail.id));
  const frame = document.createElement("iframe");
  frame.style.cssText = "width:600px;height:600px;border:0";
  frame.srcdoc = `<!doctype html><html lang="${tag}" dir="${textDirection(tag)}" data-theme="light"><head><style>${frameStylesheet()}\n${appFonts}</style></head><body data-theme="light">${template.html}</body></html>`;
  const loaded = new Promise((done) => frame.addEventListener("load", done, { once: true }));
  document.body.replaceChildren(frame);
  await loaded;
  const view = frame.contentWindow as RecordWindow;
  const doc = frame.contentDocument as Document;
  let publish: (value: TaskDetail) => void = () => {};
  view.inf = {
    state: { view: "cards" },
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
  await painted(view);
  await doc.fonts.ready;
  await painted(view);
  return doc;
}

/** Each kind's text, the lines it takes, whether it stays clear of its title, and where each title starts. */
function readKinds(doc: Document, rtl: boolean) {
  const lines = [...doc.querySelectorAll('[data-record-section="cards"] [data-record-card]')];
  if (lines.length === 0) throw new Error("the record draws no Cards line");
  const kinds = lines.map((line) => {
    const [kind, title] = line.children;
    if (!kind || !title)
      throw new Error(`the Cards line "${line.textContent}" has no kind and title`);
    // The kind's own text, not its box: an overrun draws past the box.
    const ink = doc.createRange();
    ink.selectNodeContents(kind);
    const inkBox = ink.getBoundingClientRect();
    const titleBox = title.getBoundingClientRect();
    return {
      text: kind.textContent ?? "",
      lines: new Set([...ink.getClientRects()].map((part) => Math.round(part.top))).size,
      clear: rtl ? inkBox.left >= titleBox.right : inkBox.right <= titleBox.left,
      start: Math.round(rtl ? titleBox.right : titleBox.left),
    };
  });
  return { kinds, starts: new Set(kinds.map((kind) => kind.start)) };
}

test("every Cards kind reads on one line in every catalog language, clear of its title, titles at one edge", async () => {
  const home = await seededHome();
  const detailOf = home["inf:tasks:detail"];
  if (typeof detailOf !== "function") throw new Error("the seeded home answers its task's record");
  const detail = (await detailOf("record-card-kinds")) as TaskDetail;

  const read: Record<
    string,
    { kinds: string[]; wrapped: string[]; touching: string[]; edges: number }
  > = {};
  const expected: typeof read = {};
  for (const tag of m.CATALOG_LANGUAGES) {
    const doc = await drawCards(tag, detail);
    const { kinds, starts } = readKinds(doc, textDirection(tag) === "rtl");
    read[tag] = {
      kinds: kinds.map((kind) => kind.text).sort(),
      wrapped: kinds
        .filter((kind) => kind.lines !== 1)
        .map((kind) => `${kind.text}: ${kind.lines} lines`),
      touching: kinds.filter((kind) => !kind.clear).map((kind) => kind.text),
      edges: starts.size,
    };
    expected[tag] = {
      kinds: inLanguage(tag, () => [m.recordCardDecision(), m.recordCardNote()]).sort(),
      wrapped: [],
      touching: [],
      edges: 1,
    };
  }
  expect(read).toEqual(expected);
});
