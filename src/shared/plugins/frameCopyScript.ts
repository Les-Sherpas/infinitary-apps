/**
 * Trusted bridge code for a block of exact text a card holds for the captain
 * to take out of the app (docs/card-authoring.md, "Text to take out"),
 * spliced into `FRAME_BRIDGE_SCRIPT` after `FRAME_PRESS_SCRIPT`, whose
 * `press` it reads.
 *
 * `decorateCopies()` draws one Copy button in the top-right corner of each
 * body element marked `data-inf-copy`. A `button` so marked is the
 * administrator command's own Copy from before the mark (0.8.19 and earlier
 * cards), which its card's own script still drives, so it is never a block.
 *
 * The button's word is drawn by the stylesheet from its `data-inf-word`
 * (`::before`), never as its text, so the block's `innerText` - the text the
 * captain sees, every line, blank line and indent, without a hidden part -
 * holds no Copy. The words come from the document's own `<html>`
 * (`FRAME_COPY_WORD_ATTRIBUTE` in ./bridge.ts, written by ./frameDocument.ts), in the frame's
 * language; the bridge carries no language of its own.
 *
 * Only a person's press copies: a trusted click (a mouse, a tap, or Enter or
 * Space on the focused button), or the click `FRAME_PRESS_SCRIPT` sends for a
 * finger's held press (`press.clicking`), which a body's script cannot name. A body's own
 * `click()` does nothing. The copy writes plain text alone: the `copy`
 * listener below, held on the window's capture before any body script runs,
 * sets `text/plain` and stops every later listener, so neither the app's
 * colors nor a body's own copy handler reach the clipboard. Where the
 * browser refuses the copy command - a phone's web view may - the frame asks
 * its host with the one-way `copy` message, which a phone's host hands to
 * the device's own clipboard only inside the captain's press.
 */
import {
  FRAME_COPIED_WORD_ATTRIBUTE,
  FRAME_COPY_TEXT_MAX,
  FRAME_COPY_WORD_ATTRIBUTE,
} from "./bridge";

/** How long Copied shows before the button reads Copy again, in ms. */
export const FRAME_COPIED_MS = 1500;

export const FRAME_COPY_SCRIPT = `  var copying = { text: null, wrote: false };
  var COPY_BLOCK = "[data-inf-copy]:not(button):not(input):not(select):not(textarea):not(option)";
  listen.call(window, "copy", function (event) {
    if (copying.text === null) return;
    event.clipboardData.setData("text/plain", copying.text);
    copying.wrote = true;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  function copyWord(attribute, fallback) {
    return document.documentElement.getAttribute(attribute) || fallback;
  }
  function copyShow(button, copied) {
    var word = copied ? copyWord(${JSON.stringify(FRAME_COPIED_WORD_ATTRIBUTE)}, "Copied") : copyWord(${JSON.stringify(FRAME_COPY_WORD_ATTRIBUTE)}, "Copy");
    button.setAttribute("data-inf-word", word);
    button.setAttribute("aria-label", word);
    if (copied) button.setAttribute("data-inf-copied", "");
    else button.removeAttribute("data-inf-copied");
  }
  function copyPress(event) {
    if (!event.isTrusted && event !== press.clicking) return;
    var button = event.currentTarget;
    var block = button.parentElement;
    if (!block || !block.matches(COPY_BLOCK)) return;
    var text = block.innerText;
    copying.text = text;
    copying.wrote = false;
    var done = false;
    try { done = document.execCommand("copy") && copying.wrote; } catch (e) { done = false; }
    copying.text = null;
    if (!done) {
      if (text.length > ${FRAME_COPY_TEXT_MAX}) return;
      post({ type: "copy", text: text });
    }
    copyShow(button, true);
    clearTimeout(button.infCopied);
    button.infCopied = setTimeout(function () { copyShow(button, false); }, ${FRAME_COPIED_MS});
  }
  function decorateCopies() {
    var blocks = document.querySelectorAll(COPY_BLOCK);
    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      var first = block.firstElementChild;
      if (first && first.hasAttribute("data-inf-copy-button")) continue;
      var button = document.createElement("button");
      button.type = "button";
      button.setAttribute("data-inf-copy-button", "");
      copyShow(button, false);
      listen.call(button, "click", copyPress);
      block.insertBefore(button, block.firstChild);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", decorateCopies, { once: true });
  else decorateCopies();
  new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var record = records[i];
      if (record.type === "attributes" || record.addedNodes.length) { decorateCopies(); return; }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-inf-copy"] });
`;
