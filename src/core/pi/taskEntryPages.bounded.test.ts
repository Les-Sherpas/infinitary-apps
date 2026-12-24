import { expect, it, vi } from "vitest";
import type { TaskQueryRow } from "../tasks/taskQuery";
import { parseTaskEntries, TASK_ENTRIES_DEFAULT_CHARACTERS } from "./taskEntryPages";
import {
  createTasksQueryTool,
  LIST_PAGING_RESTART,
  parseTasksFieldPage,
  TASK_QUERY_PAGE_CHARACTERS,
} from "./taskTools";

// The 1,364 histories with 5 limits ran in under 10 s on a MacBook Pro.
vi.setConfig({ testTimeout: 60_000 });

// Intent: INF-17284, the approved plan's words - a by-key read of timeline or reports "honors
// --limit N: the newest N entries, newest first. With no limit it returns the newest entries that
// fit 8,000 characters and says how to read older ones." As rules:
// 1. following each page's `next` shows every entry of the first read's copy once, newest first,
//    and ends, whatever arrives meanwhile;
// 2. a page holds the limit asked for, or fewer only where one more would pass a page; with no
//    limit it stays within 8,000 characters unless its one entry alone is longer;
// 3. an entry's part left out for size is named, and the offset named beside it gives the entry.
// Bounded check: every history of up to 4 reports, each short, past half the default page, past
// the default page or past a whole page, read with no limit and with limits 1, 2, 3 and 100, with
// a report arriving after every page.

const PROSE = "The axis labels fit and the legend stays below the title. ";
const SIZES = [90, 4_500, 9_000, 60_000];
const LIMITS = [undefined, 1, 2, 3, 100];

type Report = { event_id: number; at: number; text: string };

function report(id: number, chars: number): Report {
  return {
    event_id: id,
    at: 1798070000000 + id * 60_000,
    text: PROSE.repeat(Math.ceil(chars / PROSE.length)).slice(0, chars),
  };
}

function histories(longest: number): number[][] {
  let grown: number[][] = [[]];
  const all: number[][] = [];
  for (let length = 1; length <= longest; length++) {
    grown = grown.flatMap((sizes) => SIZES.map((size) => [...sizes, size]));
    all.push(...grown);
  }
  return all;
}

function toolOver(reports: Report[]) {
  const row = {
    key: "INF-88",
    task_id: "3f9d11ab",
    kind: "work",
    status: "active",
    title: "Check the chart preview",
    project: "INF",
    priority: 2,
    updated_at: "2026-12-23T18:00:00.000Z",
  } as TaskQueryRow;
  return createTasksQueryTool(() => ({
    rows: [{ ...row, reports: [...reports] } as unknown as TaskQueryRow],
    total: 1,
  }));
}

it("shows every report once, newest first, across the pages each read names", async () => {
  let cutEntries = 0;
  let fullPages = 0;
  for (const sizes of histories(4)) {
    for (const limit of LIMITS) {
      const saved = sizes.map((size, index) => report(index + 1, size));
      const live = [...saved];
      const tool = toolOver(live);
      const label = JSON.stringify({ sizes, limit });
      const seen: number[] = [];
      const asked = limit === undefined ? {} : { limit };
      let text = (await tool.run({ key: "INF-88", field: "reports", ...asked })).text;
      for (;;) {
        const page = parseTaskEntries(text);
        if (!page) throw new Error(`${label} is no page of entries: ${text.slice(0, 80)}`);
        const shown = page.entries as (Partial<Report> & { omitted?: string[] })[];
        expect(shown.length, label).toBeGreaterThan(0);
        expect(shown.length, label).toBeLessThanOrEqual(limit ?? saved.length);
        expect([page.from, page.to, page.total], label).toEqual([
          seen.length + 1,
          seen.length + shown.length,
          saved.length,
        ]);
        expect(Buffer.byteLength(text), label).toBeLessThanOrEqual(TASK_QUERY_PAGE_CHARACTERS);
        if (limit === undefined && shown.length > 1)
          expect(text.length, label).toBeLessThanOrEqual(TASK_ENTRIES_DEFAULT_CHARACTERS);
        if (limit !== undefined && page.to < saved.length && shown.length < limit) {
          // Short of the limit only where the next entry would pass a page or its shell's band.
          const next = saved[saved.length - page.to - 1]!;
          expect(text.length + JSON.stringify(next).length, label).toBeGreaterThan(29_000);
          fullPages++;
        }
        for (const entry of shown) {
          const whole = saved[saved.length - seen.length - 1]!;
          seen.push(entry.event_id!);
          if (!entry.omitted) {
            expect(entry, label).toEqual(whole);
            continue;
          }
          cutEntries++;
          expect(entry, label).not.toHaveProperty("text");
          const [, part, chars, offset] =
            /^(\w+) \((\d+) characters\): read this field with offset (\d+)$/.exec(
              entry.omitted[0]!,
            )!;
          expect([part, Number(chars)], label).toEqual(["text", JSON.stringify(whole.text).length]);
          const read = parseTasksFieldPage(
            (await tool.run({ key: "INF-88", field: "reports", offset: Number(offset) })).text,
          );
          expect(read?.text.startsWith(JSON.stringify(whole).slice(0, 2_000)), label).toBe(true);
        }
        live.push(report(live.length + 1, 90));
        if (!page.next) break;
        text = (await tool.run({ next: page.next })).text;
      }
      expect(seen, label).toEqual(saved.map(({ event_id }) => event_id).reverse());
    }
  }
  // The bound reaches entries longer than a page, and pages cut short of their limit.
  expect(cutEntries).toBeGreaterThan(0);
  expect(fullPages).toBeGreaterThan(0);
});

it("answers a history with nothing in it, a limit beside an offset, and a next it no longer keeps", async () => {
  const empty = toolOver([]);
  expect((await empty.run({ key: "INF-88", field: "reports" })).text).toBe(
    "field reports, no entries",
  );
  const tool = toolOver([1, 2, 3].map((id) => report(id, 90)));
  const read = async (extra: object) =>
    (await tool.run({ key: "INF-88", field: "reports", ...extra })).text;
  expect(await read({ limit: 1, offset: 2 })).toMatch(/give one of them\.$/);
  // Both evening reads that gave the two gave offset 1 beside the limit they asked for.
  const newest = parseTaskEntries(await read({ limit: 1, offset: 1 }))!;
  expect([newest.from, newest.to, newest.total]).toEqual([1, 1, 3]);
  const next = parseTaskEntries(await read({ limit: 1 }))!.next!;
  // Its key and field may ride along, as a reader copies the whole call; another field may not.
  expect(parseTaskEntries(await read({ next }))?.from).toBe(2);
  expect((await tool.run({ key: "INF-88", field: "timeline", next })).text).toBe(
    "This next continues INF-88's reports; give it alone.",
  );
  for (let later = 0; later < 4; later++) await read({ limit: 1 });
  expect((await tool.run({ next })).text).toBe(LIST_PAGING_RESTART);
  expect(await read({ next })).toBe(LIST_PAGING_RESTART);
});
