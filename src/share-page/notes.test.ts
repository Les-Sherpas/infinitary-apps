import { describe, expect, it } from "vitest";
import { noteThreads, type OpenNote } from "./notes";

// The plan's spec on INF-14427: replies are flat, and after a revision "notes on changed parts move under 'On an
// earlier version'".

function note(
  id: string,
  at: number,
  extra: Partial<OpenNote> = {},
  version = 1,
  excerpt?: string,
): OpenNote {
  return {
    id,
    guest: 1,
    sealed: "x",
    at,
    ...extra,
    note: {
      text: `note ${id}`,
      version,
      ...(excerpt ? { at: { start: 10, kind: "paragraph", excerpt } } : {}),
    },
  };
}

describe("notes on a shared card", () => {
  it("lists each note with its replies under it, oldest first", () => {
    const { now } = noteThreads(
      [
        note("b", 2),
        note("a", 1),
        note("r2", 4, { parent: "a" }),
        note("r1", 3, { parent: "a" }),
        note("lost", 5, { parent: "gone" }),
      ],
      1,
      () => undefined,
    );
    expect(now.map((thread) => [thread.note.id, thread.replies.map((reply) => reply.id)])).toEqual([
      ["a", ["r1", "r2"]],
      ["b", []],
    ]);
  });

  it("moves a note whose part a later version changed under the earlier version", () => {
    const words = (start: number) =>
      start === 10 ? "The card draws   whole on a phone." : undefined;
    const { now, earlier } = noteThreads(
      [
        note("kept", 1, {}, 1, "The card draws whole"),
        note("changed", 2, {}, 1, "The card loses its scripts"),
        note("new", 3, {}, 2, "Anything"),
      ],
      2,
      words,
    );
    expect(now.map((thread) => thread.note.id)).toEqual(["kept", "new"]);
    expect(earlier.map((thread) => thread.note.id)).toEqual(["changed"]);
  });
});
