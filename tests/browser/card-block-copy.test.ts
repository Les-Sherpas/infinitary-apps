import { FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameCsp } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { cardStylesheet } from "../../src/renderer/src/cards/prototypeSrcdoc";
import { expect, test } from "vitest";
import { commands, userEvent } from "vitest/browser";

/**
 * Copy on a card's block of exact text (#501: a card held a ready-to-send
 * email, and the author selected it by hand, expecting one click to copy the
 * exact block, without sending it or risking missed lines). A block marked
 * `data-inf-copy` gets the bridge's own Copy; a person's press puts the
 * block's shown text on the clipboard as plain text, every line, blank line
 * and indent, without the button's word or a hidden part, and a card's own
 * script cannot press it. The body goes through the real bridge, frame
 * document and card stylesheet in a sandboxed frame, as a card's mount draws
 * it; the clipboard is headless Chromium's own, read back by a paste.
 */

const FRAME = "block-copy";

const BODY = `
  <p>I drafted the reply to the venue below. Nothing is sent.</p>
  <div data-inf-copy id="email"><p>Hi Dana,</p><p>Thanks for holding the hall for <b>March 14</b>.</p><p>Best,<br>Sam</p></div>
  <pre class="inf-mono" data-inf-copy id="command">cd ~/venue-site

  npm run build<span hidden> --secret</span>
	rsync -a dist/ host:/srv/venue</pre>
  <p id="plain">An explanation that is not marked.</p>`;

// Worked out from BODY as a person sees it: a paragraph break is one blank
// line, <br> one line break, and the hidden part shows nothing.
const EMAIL = "Hi Dana,\n\nThanks for holding the hall for March 14.\n\nBest,\nSam";
const COMMAND = "cd ~/venue-site\n\n  npm run build\n\trsync -a dist/ host:/srv/venue";

/** The body's own script, which presses Copy on the command the only ways a script can. */
const SCRIPT = `window.pressByScript = function () {
  var button = document.querySelector("#command > [data-inf-copy-button]");
  button.click();
  button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
};`;

async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

type Heard = { type: string; text?: string };

async function mount(): Promise<Heard[]> {
  const frameDocument = buildFrameDocument({
    csp: frameCsp([await scriptHash(SCRIPT)]),
    theme: "dark",
    style: cardStylesheet(),
    html: BODY,
    script: SCRIPT,
  });
  const frame = document.createElement("iframe");
  frame.name = FRAME;
  frame.title = FRAME;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = "width:600px;height:420px;border:0";
  const heard: Heard[] = [];
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data as Heard & { document?: unknown };
    heard.push(data);
    if (data.type !== "ready") return;
    frame.contentWindow?.postMessage(
      { fm: FRAME_BRIDGE_VERSION, type: "keys", pictures: true, escape: false },
      "*",
    );
    frame.contentWindow?.postMessage(
      { fm: FRAME_BRIDGE_VERSION, type: "initialize", document: data.document },
      "*",
    );
  });
  frame.srcdoc = frameDocument;
  document.body.replaceChildren(frame);
  return heard;
}

function inFrame<T>(read: () => T): Promise<T> {
  return commands.evaluateInFrame(FRAME, read.toString()) as Promise<T>;
}

const modifier = navigator.platform.includes("Mac") ? "Meta" : "Control";

/** What the clipboard holds, as plain text and as rich text, read back by pasting into a field of the test's own. */
async function clipboard(): Promise<{ plain: string; html: string }> {
  const sink = document.createElement("div");
  sink.contentEditable = "true";
  Object.assign(sink.style, { position: "fixed", left: "0", bottom: "0", width: "240px", height: "40px" });
  document.body.append(sink);
  let read: { plain: string; html: string } | undefined;
  sink.addEventListener(
    "paste",
    (event) => {
      read = {
        plain: event.clipboardData?.getData("text/plain") ?? "",
        html: event.clipboardData?.getData("text/html") ?? "",
      };
      event.preventDefault();
    },
    { once: true },
  );
  sink.focus();
  await userEvent.keyboard(`{${modifier}>}v{/${modifier}}`);
  await expect.poll(() => read).toBeDefined();
  sink.remove();
  return read ?? { plain: "", html: "" };
}

/** Each Copy's block and words, as drawn. */
function copies() {
  return inFrame(() =>
    [...document.querySelectorAll("[data-inf-copy-button]")].map((button) => ({
      block: button.parentElement?.id,
      word: button.getAttribute("data-inf-word"),
      first: button.parentElement?.firstElementChild === button,
    })),
  );
}

test("a press on a marked block's Copy puts its exact shown text on the clipboard as plain text", async () => {
  const heard = await mount();
  await expect.poll(copies).toEqual([
    { block: "email", word: "Copy", first: true },
    { block: "command", word: "Copy", first: true },
  ]);

  await commands.clickInFrame(FRAME, "#email > [data-inf-copy-button]", { x: 0.5, y: 0.5 });
  expect(await clipboard()).toEqual({ plain: EMAIL, html: "" });
  expect(
    await inFrame(() => document.querySelector("#email > [data-inf-copy-button]")?.getAttribute("data-inf-word")),
  ).toBe("Copied");

  await commands.clickInFrame(FRAME, "#command > [data-inf-copy-button]", { x: 0.5, y: 0.5 });
  expect((await clipboard()).plain).toBe(COMMAND);
  // Copied reads Copy again a moment later.
  await expect
    .poll(() => inFrame(() => document.querySelector("#email > [data-inf-copy-button]")?.getAttribute("data-inf-word")), { timeout: 4000 })
    .toBe("Copy");
  // Chromium's own copy held, so the frame asked the host for nothing.
  expect(heard.filter((message) => message.type === "copy")).toEqual([]);
});

test("Copy is a Tab stop, and Enter or Space on it copies", async () => {
  await mount();
  await expect.poll(copies).toHaveLength(2);
  await commands.clickInFrame(FRAME, "#plain", { x: 0.1, y: 0.5 });
  await inFrame(() => {
    // Back to the frame's start, so the first Tab reaches the first Copy.
    (document.activeElement as HTMLElement | null)?.blur();
    getSelection()?.removeAllRanges();
  });
  await userEvent.keyboard("{Tab}");
  expect(await inFrame(() => (document.activeElement as HTMLElement | null)?.parentElement?.id)).toBe("email");
  await userEvent.keyboard("{Enter}");
  expect((await clipboard()).plain).toBe(EMAIL);

  await inFrame(() => document.querySelector<HTMLElement>("#email > [data-inf-copy-button]")?.focus());
  await userEvent.keyboard("{Tab}");
  expect(await inFrame(() => (document.activeElement as HTMLElement | null)?.parentElement?.id)).toBe("command");
  await userEvent.keyboard(" ");
  expect((await clipboard()).plain).toBe(COMMAND);
});

test("a finger's held press on Copy copies, as on a phone", async () => {
  await mount();
  await expect.poll(copies).toHaveLength(2);
  await commands.holdTouchInFrame(FRAME, "#command > [data-inf-copy-button]", 400);
  expect((await clipboard()).plain).toBe(COMMAND);
});

test("a card's own script cannot press Copy", async () => {
  const heard = await mount();
  await expect.poll(copies).toHaveLength(2);
  await commands.clickInFrame(FRAME, "#email > [data-inf-copy-button]", { x: 0.5, y: 0.5 });
  expect((await clipboard()).plain).toBe(EMAIL);

  await inFrame(() => (window as unknown as { pressByScript: () => void }).pressByScript());
  await inFrame(() => new Promise((done) => requestAnimationFrame(done)));
  expect((await clipboard()).plain).toBe(EMAIL);
  expect(
    await inFrame(() => document.querySelector("#command > [data-inf-copy-button]")?.getAttribute("data-inf-word")),
  ).toBe("Copy");
  expect(heard.filter((message) => message.type === "copy")).toEqual([]);
});
