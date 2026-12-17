import { randomUUID } from "node:crypto";

/** How a page's protocol takes a command for its own frames. */
type PromptSend = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

/**
 * Give a built-in engine page a working `prompt` (docs/task-browser.md, "A
 * page's dialog"). Electron replaces the main frame's `prompt` with one that
 * throws, in the page's own world and in Electron's, so the page fails
 * before any dialog reaches the protocol. A world the protocol makes is
 * neither, and keeps Chromium's own `prompt`: the page's `prompt` calls it
 * there through an event the page dispatches and the world hears in the same
 * call, so the page's script stays stopped on the dialog as it would in a
 * person's browser, and the answer comes back through the protocol as an
 * alert's and a confirm's do.
 *
 * The event's name is new for each page, so the page's own script never
 * hears it by chance; the text goes on a detached element the event carries,
 * since the two worlds share the document's nodes but not their objects.
 * Both scripts read what they call before the page's own script runs, so a
 * page that replaces those later changes nothing here.
 */
export async function givePagePrompt(send: PromptSend): Promise<void> {
  const event = `infinitary-prompt-${randomUUID()}`;
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: promptWorldScript(event),
    worldName: "infinitary-prompt",
    runImmediately: true,
  });
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: pagePromptScript(event),
    runImmediately: true,
  });
}

/** In the protocol's world: raise Chromium's own prompt for the page. */
function promptWorldScript(event: string): string {
  // i18n-exempt: script source the page runs, never read by a person.
  return `(() => {
  const own = window.prompt;
  const apply = Reflect.apply;
  const get = Element.prototype.getAttribute;
  const set = Element.prototype.setAttribute;
  window.addEventListener(${JSON.stringify(event)}, (raised) => {
    const box = raised.relatedTarget;
    if (!box) return;
    const answer = apply(own, window, [apply(get, box, ["message"]), apply(get, box, ["value"])]);
    if (answer !== null) apply(set, box, ["answer", answer]);
  }, true);
})();`;
}

/**
 * In the page's world, after Electron's replacement: the page's `prompt`.
 * Its arguments become text as the browser's own would: a missing message
 * or answer is empty.
 */
function pagePromptScript(event: string): string {
  // i18n-exempt: script source the page runs, never read by a person.
  return `(() => {
  const apply = Reflect.apply;
  const create = Document.prototype.createElement;
  const get = Element.prototype.getAttribute;
  const set = Element.prototype.setAttribute;
  const has = Element.prototype.hasAttribute;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const Raised = FocusEvent;
  const text = String;
  const page = window;
  const doc = document;
  Object.defineProperty(page, "prompt", {
    value: { prompt(message, value) {
      const box = apply(create, doc, ["span"]);
      apply(set, box, ["message", message === undefined ? "" : text(message)]);
      apply(set, box, ["value", value === undefined ? "" : text(value)]);
      apply(dispatch, page, [new Raised(${JSON.stringify(event)}, { relatedTarget: box })]);
      return apply(has, box, ["answer"]) ? apply(get, box, ["answer"]) : null;
    } }.prompt,
    writable: true,
    enumerable: true,
    configurable: true,
  });
})();`;
}
