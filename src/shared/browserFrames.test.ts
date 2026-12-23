import { afterEach, describe, expect, it } from "vitest";
import {
  BROWSER_FRAME_BASE_GLOBAL,
  inBrowserFrames,
  windowFrameDocument,
  windowFrameMessage,
  windowFrameOutbound,
  windowFrameText,
} from "./browserFrames";

// The captain's choice on the browser door's review (2026-12-22): show pictures, scripted
// parts and panels in a paired browser now, each frame still sandboxed.

const BASE = "https://mac.tail1234.ts.net:47624/frame/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/";
const MEDIA = "app-frame://media/t1-0123456789abcdef0123456789abcdef.mp4";
const POSTER = "app-frame://images/t1-0123456789abcdef0123456789abcdef.png";

const inBrowser = () => Object.assign(globalThis, { [BROWSER_FRAME_BASE_GLOBAL]: BASE });

afterEach(() => {
  delete (globalThis as Record<string, unknown>)[BROWSER_FRAME_BASE_GLOBAL];
});

describe("inBrowserFrames", () => {
  it("moves addresses, host sources and the scheme source of a frame policy to the base", () => {
    expect(
      inBrowserFrames(
        "default-src 'none'; font-src app-frame://fonts; img-src data: app-frame:; script-src 'sha256-x'",
        BASE,
      ),
    ).toBe(
      `default-src 'none'; font-src ${BASE}fonts/; img-src data: ${BASE}; script-src 'sha256-x'`,
    );
  });
});

describe("windowFrameDocument", () => {
  it("leaves a desktop window's document as it is", () => {
    const html = `<img src="${POSTER}">`;
    expect(windowFrameDocument(html)).toBe(html);
  });

  it("loads a card's pictures and policy from the base, keeping its scripts and demo names", () => {
    inBrowser();
    const script = `<script>var DEMO_SOURCE = "app-frame://media/";</script>`;
    const html = `<meta http-equiv="Content-Security-Policy" content="img-src data: app-frame:">${script}<figure data-inf-demo="${MEDIA}"><img src="${POSTER}"></figure>`;
    expect(windowFrameDocument(html)).toBe(
      `<meta http-equiv="Content-Security-Policy" content="img-src data: ${BASE}">${script}<figure data-inf-demo="${MEDIA}"><img src="${BASE}images/t1-0123456789abcdef0123456789abcdef.png"></figure>`,
    );
  });
});

describe("windowFrameMessage", () => {
  it("reads a browser frame's addresses back at the scheme, which windowFrameText loads again", () => {
    inBrowser();
    const loaded = `${BASE}images/t1-0123456789abcdef0123456789abcdef.png`;
    const message = { fm: 1, type: "demo", src: MEDIA, poster: { src: loaded, alt: "Run" } };
    expect(windowFrameMessage(message)).toEqual({
      fm: 1,
      type: "demo",
      src: MEDIA,
      poster: { src: POSTER, alt: "Run" },
    });
    expect(windowFrameText(POSTER)).toBe(loaded);
  });
});

describe("windowFrameOutbound", () => {
  // The browser door's review (frame-pictures-unmapped): the Record panel draws each proof's
  // picture from the address its read result names.
  it("sends a panel the addresses it loads, at the base, and a file's bytes as they are", () => {
    inBrowser();
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const message = {
      fm: 1,
      type: "result",
      value: { proofs: [{ description: "Settings, Devices", picture: POSTER, media: MEDIA }] },
      bytes,
    };
    const sent = windowFrameOutbound(message);
    expect(sent).toEqual({
      fm: 1,
      type: "result",
      value: {
        proofs: [
          {
            description: "Settings, Devices",
            picture: `${BASE}images/t1-0123456789abcdef0123456789abcdef.png`,
            media: `${BASE}media/t1-0123456789abcdef0123456789abcdef.mp4`,
          },
        ],
      },
      bytes,
    });
    expect(sent.bytes).toBe(bytes);
    expect(windowFrameMessage(sent)).toEqual(message);
  });

  it("sends a desktop window's message as it is", () => {
    const message = { fm: 1, picture: POSTER };
    expect(windowFrameOutbound(message)).toBe(message);
  });
});
