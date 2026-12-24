import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { type FileHandle, open } from "node:fs/promises";
import { join } from "node:path";
import { fenced, fencedAnswer } from "@shared/outsideData";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ClearedFiles, type DueKind, dueRule, PIECE_BYTES, rewrite } from "./outsideDataFiles";

vi.mock("node:fs/promises", { spy: true });

/**
 * A pass over words from outside reads a saved file a piece at a time, and a
 * visit tried again skips the files it already found clear (INF-17642: "The
 * clean-up must still remove exactly the same words"; docs/task-retention.md,
 * "Words from outside"). Two rules, each checked on every case up to its
 * bound, on real files:
 *
 * 1. Wherever a read of a file ends, a pass replaces every due passage and
 *    leaves every other byte as it was.
 *    Bound: the files below, with every read cut at each length from one
 *    byte to the whole file.
 * 2. A visit tried again finds something due in a file whenever the file
 *    holds a passage that is due by then.
 *    Bound: two files, and every sequence of five events among: a passage
 *    is written to either, another line is written to the first, an hour
 *    passes, the captain deletes everything read so far, and the visit is
 *    tried.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const READ = Date.UTC(2026, 8, 20, 16, 5);
const RECENT = READ + 20 * DAY;
const NOTE = "[Google content deleted]";
const LEGACY = [{ label: "google-data", names: ["google"] }];
/** Google's words read by `until`, as `SavedOutsideData` asks for them. */
const kinds = (until: number): DueKind[] => [{ label: "google-data", until, note: NOTE }];

const words = "Ça va, Ada? 請求書 2214 🧾 is attached.\n\nLena";
const fence = (at: number) => ({ label: "google-data", value: "6b1f0c9e2a4d7385", at });
const whole = fencedAnswer(words, fence(READ));

const afterEachTest: (() => void)[] = [];
afterEach(() => {
  for (const undo of afterEachTest.splice(0)) undo();
});

/** Every file opened from here gives at most `length` bytes a read, as a disk may. */
function readsEndAfter(length: () => number): void {
  const opened = vi.mocked(open);
  const real = opened.getMockImplementation();
  opened.mockImplementation(async (...asked) => {
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    const handle = await actual.open(...asked);
    const read = handle.read.bind(handle) as (
      into: Buffer,
      offset: number,
      length: number,
      position: number,
    ) => ReturnType<FileHandle["read"]>;
    handle.read = ((into: Buffer, offset: number, most: number, position: number) =>
      read(into, offset, Math.min(most, length()), position)) as FileHandle["read"];
    return handle;
  });
  afterEachTest.push(() => {
    opened.mockReset();
    if (real) opened.mockImplementation(real);
  });
}

/** A Pi session's line: a shell call, or the result of one. */
const call = (id: string, command: string) =>
  JSON.stringify({
    type: "message",
    timestamp: new Date(READ).toISOString(),
    message: {
      role: "assistant",
      content: [{ type: "toolCall", id, name: "bash", arguments: { command } }],
    },
  });
const result = (id: string, text: string, at = READ) =>
  JSON.stringify({
    type: "message",
    timestamp: new Date(at).toISOString(),
    message: { role: "toolResult", toolCallId: id, content: [{ type: "text", text }] },
  });

describe("reading a saved file in pieces", () => {
  // Each line beside what it reads once the words read by READ are gone.
  const lines: [saved: string, after: string][] = [
    [call("c0", "ls"), call("c0", "ls")],
    // Read before the fence existed: the call that fetched it names its result.
    [
      call("c1", "infinitary-integrations-axi call Google read_message"),
      call("c1", "infinitary-integrations-axi call Google read_message"),
    ],
    ["", ""],
    [result("c0", `if [[ -f 請求書.pdf ]]; then`), result("c0", `if [[ -f 請求書.pdf ]]; then`)],
    [result("c1", words), result("c1", NOTE)],
    [result("c2", `exit 0\n${whole}`), result("c2", `exit 0\n${NOTE}`)],
    [
      result("c3", `${fenced("é", fence(READ))} ${fenced("ü", fence(RECENT))}`),
      result("c3", `${NOTE} ${fenced("ü", fence(RECENT))}`),
    ],
    [result("c4", "Filed 🧾"), result("c4", "Filed 🧾")],
  ];
  // The client is still writing its last line.
  const unended = result("c5", whole).slice(0, -20);
  const cases = [
    {
      name: "a conversation",
      file: "2026-09-20T16-05-00-000Z_01a09ddd.jsonl",
      saved: `${lines.map(([saved]) => saved).join("\n")}\n${unended}`,
      after: `${lines.map(([, after]) => after).join("\n")}\n${unended}`,
    },
    {
      name: "a spilled output",
      file: "toolu_01.txt",
      saved: `exit 0\n${whole}\n${fenced("ü", fence(RECENT))} 🧾`,
      after: `exit 0\n${NOTE}\n${fenced("ü", fence(RECENT))} 🧾`,
    },
  ];

  it.each(cases)(
    "replaces what is due and nothing else, wherever a read of $name ends",
    async ({ file: name, saved, after }) => {
      const file = join(scratchDir("fm-pieces-"), name);
      const size = Buffer.byteLength(saved);
      let length = 1;
      readsEndAfter(() => length);
      for (; length <= size; length += 1) {
        writeFileSync(file, saved);
        await rewrite(file, dueRule(kinds(READ)), LEGACY);
        expect(readFileSync(file, "utf8"), `reads of ${length} bytes`).toBe(after);
      }
    },
    60_000,
  );

  it("replaces what is due in and after a line longer than a piece", async () => {
    const file = join(scratchDir("fm-pieces-"), "2026-09-20T16-05-00-000Z_01a09ddd.jsonl");
    const log = "請求書 2214 filed 🧾 ".repeat(Math.ceil((2.5 * PIECE_BYTES) / 28));
    const long = result("c0", log);
    expect(Buffer.byteLength(long)).toBeGreaterThan(2 * PIECE_BYTES);
    const saved = [long, result("c2", whole), result("c3", `${log}${whole}`), long, ""];
    writeFileSync(file, saved.join("\n"));
    expect(await rewrite(file, dueRule(kinds(READ)), LEGACY)).toBe(2);
    const after = [long, result("c2", NOTE), result("c3", `${log}${NOTE}`), long, ""];
    expect(readFileSync(file, "utf8") === after.join("\n")).toBe(true);
  });
});

describe("trying a visit again", () => {
  const EVENTS = ["words to a", "words to b", "a line to a", "an hour", "a delete", "try"] as const;
  const LENGTH = 5;

  it("finds every file that holds a passage due by then, after every sequence of events", async () => {
    const dir = scratchDir("fm-again-");
    let tries = 0;
    let skipped = 0;
    for (let sequence = 0; sequence < EVENTS.length ** LENGTH; sequence += 1) {
      const events = Array.from(
        { length: LENGTH },
        (_, place) => EVENTS[Math.floor(sequence / EVENTS.length ** place) % EVENTS.length],
      );
      // Only a sequence that tries more than once has a visit tried again.
      if (events.filter((event) => event === "try").length < 2) continue;
      const files = ["a", "b"].map((name) => join(dir, `${sequence}-${name}.jsonl`));
      /** When each file's passages were read, kept by the test. */
      const read: number[][] = [[READ], [READ + HOUR]];
      let now = READ + 30 * DAY - 1;
      let deleted = Number.NEGATIVE_INFINITY;
      const write = (at: number, line: string) => appendFileSync(files[at] ?? "", `${line}\n`);
      for (const [index, [at = 0]] of read.entries())
        write(index, result("c0", fenced("Invoice 2214", fence(at))));
      const cleared = new ClearedFiles();
      for (const event of events) {
        if (event === "words to a" || event === "words to b") {
          const index = event === "words to a" ? 0 : 1;
          write(index, result("c1", fenced("Invoice 2215", fence(now))));
          read[index]?.push(now);
        } else if (event === "a line to a") write(0, result("c2", "Filed"));
        else if (event === "an hour") now += HOUR;
        else if (event === "a delete") deleted = now;
        else {
          const until = Math.max(now - 30 * DAY, deleted);
          vi.mocked(open).mockClear();
          const found = await cleared.dueIn(files, { kinds: kinds(until), legacy: LEGACY }, 0);
          tries += 1;
          skipped += files.length - vi.mocked(open).mock.calls.length;
          const due = files.filter((_, index) => read[index]?.some((at) => at <= until));
          expect(
            found.map(({ file }) => file),
            events.join(", "),
          ).toEqual(due);
        }
        // A tick of the app's clock, so words written after a delete are newer than it.
        now += 1;
      }
    }
    expect(tries).toBeGreaterThan(1_000);
    // The memory is what is under check: a visit that opened every file each time would pass trivially.
    expect(skipped).toBeGreaterThan(500);
  }, 60_000);
});
