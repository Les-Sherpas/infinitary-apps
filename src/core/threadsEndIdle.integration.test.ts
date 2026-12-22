import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runAlone } from "../../tests/helpers/runAlone";
import { scratchDir } from "../../tests/helpers/scratchDirs";

// INF-16213 read that four more threads call unref() before adding their
// first "message" listener, which in Node refs the worker again, as
// b13bdf4e98 fixed for the storage threads: run alone, each kept its plain
// Node process alive after its last answer until it was killed. A process
// that used one ends on its own once its last answer arrives, and not
// before: its answer is printed first.

async function endedOnItsOwn(ran: ReturnType<typeof runAlone>) {
  await vi.waitFor(() => expect(ran.ended, "the process never ended on its own").toBeDefined());
  expect({ ended: ran.ended, errors: ran.errors }).toEqual({
    ended: { code: 0, signal: null },
    errors: "",
  });
}

/** One event's line as `PlacedTasks.keepEvents` writes it, as `src/core/helper/outboxWriter.test.ts` has it. */
const EVENT = `${JSON.stringify({ seq: 1, at: 1_796_000_000_001, event: { type: "turn_end", taskId: "t" } })}\n`;

describe("a plain Node process that used a worker thread", () => {
  it("ends on its own once the record's thread answered its last look", async () => {
    const userData = scratchDir("infinitary-look-thread-end-");
    const database = "SQLite format 3\0";
    const transcript = '{"line":1}\n';
    mkdirSync(join(userData, "crewmates", "t1"), { recursive: true });
    writeFileSync(join(userData, "firstmate.db"), database);
    writeFileSync(join(userData, "crewmates", "t1", "transcript.jsonl"), transcript);
    const ran = runAlone(
      "src/core/standby/lookThread.ts",
      `const looks = new thread.LookThread(thread.recordPlaces(${JSON.stringify(userData)}, null), () => {});
console.log(JSON.stringify({ files: await looks.list([]), bytes: await looks.bytes() }));`,
    );
    await endedOnItsOwn(ran);
    expect(ran.output).toBe(
      `${JSON.stringify({ files: 2, bytes: Buffer.byteLength(database) + Buffer.byteLength(transcript) })}\n`,
    );
  });

  it("ends on its own once the outbox writer's last news arrived, with no close", async () => {
    const file = join(scratchDir("infinitary-outbox-thread-end-"), "outbox.jsonl");
    // The helper's own work holds its process while the writer writes, as
    // its link and timers do; once that work lets go, the writer holds none.
    const ran = runAlone(
      "src/core/helper/outboxWriter.ts",
      `const held = setInterval(() => {}, 60_000);
const writer = thread.outboxThread(
  (news) => {
    console.log(JSON.stringify(news));
    if (news.kind === "done") clearInterval(held);
  },
  (why) => console.log(why),
);
writer.send({ kind: "append", id: 1, file: ${JSON.stringify(file)}, lines: ${JSON.stringify(EVENT)}, through: 1 });`,
    );
    await endedOnItsOwn(ran);
    expect(ran.output).toBe(
      `${JSON.stringify({ kind: "synced", file, through: 1 })}\n${JSON.stringify({ kind: "done", file, id: 1 })}\n`,
    );
    expect(readFileSync(file, "utf8")).toBe(EVENT);
  });

  it("ends on its own once the outbox writer's close drained what was asked", async () => {
    const file = join(scratchDir("infinitary-outbox-thread-close-"), "outbox.jsonl");
    const ran = runAlone(
      "src/core/helper/outboxWriter.ts",
      `const writer = thread.outboxThread(() => {}, (why) => console.log(why));
writer.send({ kind: "append", id: 1, file: ${JSON.stringify(file)}, lines: ${JSON.stringify(EVENT)}, through: 1 });
await writer.close();
console.log("closed");`,
    );
    await endedOnItsOwn(ran);
    expect(ran.output).toBe("closed\n");
    expect(readFileSync(file, "utf8")).toBe(EVENT);
  });

  it("ends on its own once the freeze tally answered its last summary", async () => {
    const path = join(scratchDir("infinitary-freeze-tally-end-"), "freeze-tally.json");
    const old = "0.6.3-alpha.280";
    const build = (version: string) => ({
      computer: "a Mac",
      version,
      commit: "c1e941529438207bf1cca34c437df3c2e9d80477",
      mutable: false,
    });
    const stall = {
      incidentId: "fz-0",
      status: "completed",
      at: "2026-11-07T08:00:00.000Z",
      build: build(old),
      wallMs: 180,
      cpuMs: 170,
      frames: [{ name: "listFeed", file: "index.js", line: 52_310, column: 11 }],
    };
    const ran = runAlone(
      "src/core/freeze/freezeTally.ts",
      `const before = new thread.FreezeTally(${JSON.stringify(path)}, ${JSON.stringify(old)}, ${JSON.stringify(build(old))});
before.startRun();
before.add(${JSON.stringify(stall)});
before.stop();
const next = new thread.FreezeTally(${JSON.stringify(path)}, "0.6.3-alpha.281", ${JSON.stringify(build("0.6.3-alpha.281"))});
next.startRun();
console.log(JSON.stringify((await next.takeEarlier()).map((summary) => [summary.version, summary.stalls])));`,
    );
    await endedOnItsOwn(ran);
    expect(ran.output).toBe(`${JSON.stringify([[old, 1]])}\n`);
  });

  it("ends on its own once the kept volume thread answered a round", async () => {
    const home = scratchDir("infinitary-disk-volume-end-");
    // The first round places the folder through discovery; the second reads
    // it on the thread kept between rounds.
    const ran = runAlone(
      "src/core/placed/diskVolumes.ts",
      `const reader = new thread.DiskVolumeReader();
const roots = [{ path: ${JSON.stringify(home)}, location: { kind: "app-data" } }];
for (const round of [await reader.read(roots), await reader.read(roots)])
  console.log(JSON.stringify({ incomplete: round.incomplete, volumes: round.volumes.map((volume) => volume.location) }));`,
    );
    await endedOnItsOwn(ran);
    const round = JSON.stringify({ incomplete: false, volumes: [{ kind: "app-data" }] });
    expect(ran.output).toBe(`${round}\n${round}\n`);
  });
});
