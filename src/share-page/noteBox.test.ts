import { describe, expect, it } from "vitest";
import { noteEnter, noteFieldHeight } from "./noteBox";

// The captain's ask for the shared page's note box: "it should be made similar to how a card reply works there for
// familiarity".

const plain = {
  shift: false,
  alt: false,
  meta: false,
  ctrl: false,
  composing: false,
  inFence: false,
};

describe("Enter in the note box", () => {
  it("posts on Enter and adds a line on Shift+Enter or Option+Enter at a computer, as a card's reply does", () => {
    expect(noteEnter(plain, false)).toBe("send");
    expect(noteEnter({ ...plain, shift: true }, false)).toBe("newline");
    expect(noteEnter({ ...plain, alt: true }, false)).toBe("newline");
  });

  it("adds a line on Return at a touch screen, where Cmd+Return or Ctrl+Return posts, as the phone apps' reply does", () => {
    expect(noteEnter(plain, true)).toBe("newline");
    expect(noteEnter({ ...plain, meta: true }, true)).toBe("send");
    expect(noteEnter({ ...plain, ctrl: true }, true)).toBe("send");
    // An input method's Return confirms its candidate and adds no line, on a touch screen too.
    expect(noteEnter({ ...plain, composing: true }, true)).toBe("ignore");
  });
});

describe("the note box's height", () => {
  // The field at a computer: --text-sm (12.5px) at --leading-body (1.55) is a 19.375px line, between two --space-2
  // (8px) paddings and a 1px border on each side.
  const field = { line: 19.375, padding: 16, border: 2 };
  const lines = (count: number) => ({ ...field, scrollHeight: count * 19.375 + 16, empty: false });

  it("is one line at rest, the reply field's pill", () => {
    expect(noteFieldHeight({ ...field, scrollHeight: 35.375, empty: true })).toEqual({
      height: 37.375,
      scrolls: false,
    });
  });

  it("grows a line at a time up to five lines", () => {
    expect(noteFieldHeight(lines(3))).toEqual({ height: 76.125, scrolls: false });
    expect(noteFieldHeight(lines(5))).toEqual({ height: 114.875, scrolls: false });
  });

  it("stops at five lines and scrolls past them", () => {
    expect(noteFieldHeight(lines(7))).toEqual({ height: 114.875, scrolls: true });
  });
});
