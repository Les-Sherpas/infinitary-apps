import { join } from "node:path";
import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import { fakeClockEachTest, setup } from "../../../tests/helpers/firstmateHarness";
import { outsideCensus } from "../../../tests/helpers/statementCheck";
import { CardStore } from "../storage/cardStore";
import { KeptTaskRecords } from "../storage/keptTaskRecords";
import { ProjectStore } from "../storage/projectStore";
import { TaskLinkStore } from "../storage/taskLinkStore";
import { TaskStore } from "../storage/taskRecords";
import { TaskReferenceStore } from "../storage/taskReferenceStore";
import { seedTask } from "../tasks/seedTask";
import type { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";

/**
 * The first mate's context reads each block's per-task facts one statement
 * per kind and keeps each status list between builds until a write moves
 * it (INF-15626, part fm-context of INF-15578's plan). Its brief: "Keep the
 * context text identical for the same record: add a check that the text
 * built the new way equals today's on a record shaped like a real one."
 * Today's way read each task alone and every list afresh; `aloneAndAfresh`
 * turns the new reads off so a build reads that way again.
 */

fakeClockEachTest();

const HOUR = 3_600_000;

function card(id: string, taskId: string | undefined, title: string): Card {
  return {
    id,
    ...(taskId ? { taskId } : {}),
    author: taskId ? "crewmate" : "firstmate",
    priority: 30,
    title,
    meta: "crewmate",
    body: `<p>${title}. The change is finished and its checks passed; it needs your choice.</p>`,
    actions: [
      { id: "merge", label: "Merge", variant: "primary", default: true },
      { id: "later", label: "Later", variant: "secondary" },
    ],
    status: "ready",
    createdAt: Date.now(),
  } as Card;
}

/**
 * A record with a captain's record's live shape at a tenth of its size:
 * projects, closed history each with a resolved card, started crew, a
 * backlog with waits, parts, work built on others, follow-ups and card
 * choices, open messages attached across them, open cards with threads and
 * the captain's recent choices.
 */
function realShaped() {
  const at = Date.now();
  const open: Card[] = [];
  for (let c = 0; c < 8; c += 1) {
    const taskId = c % 4 === 0 ? undefined : `active-${c}`;
    open.push(card(taskId ? `card-${taskId}-${c}` : `card-fm-${c}`, taskId, `Work ${c} waits`));
  }
  const f = setup({
    seedCards: open,
    beforeBoot: ({ db, tasks }) =>
      outsideCensus(() => {
        const cards = new CardStore(db);
        const repoIds = Array.from({ length: 6 }, (_, p) => `repo-${p}`);
        for (const [p, id] of repoIds.entries())
          seedProject(db, { id, name: `project-${p}`, path: join("/projects", `p${p}`) });
        for (let i = 0; i < 120; i += 1) {
          vi.setSystemTime(at - 20 * 24 * HOUR + i * 60_000);
          const id = `closed-${i}`;
          seedTask(tasks, {
            id,
            title: `Closed work ${i}`,
            status: "idle",
            repoId: repoIds[i % 6],
            outcome: `Finished closed work ${i}.`,
            ...(i > 0 && i % 2 === 0
              ? { shape: { kind: "implement", basis: `closed-${i - 1}` } }
              : {}),
          });
          cards.upsert(card(`card-${id}`, id, `Closed work ${i} is done`));
          cards.resolve(`card-${id}`, "merge");
          tasks.close(id, { status: "done", reason: "merged", actor: "host" });
        }
        for (let i = 0; i < 16; i += 1) {
          vi.setSystemTime(at - 2 * 24 * HOUR + i * 60_000);
          seedTask(tasks, {
            id: `active-${i}`,
            title: `Running work ${i}`,
            status: i % 4 === 0 ? "running" : "idle",
            repoId: repoIds[i % 3],
            ...(i % 3 === 0 ? { shape: { kind: "implement", basis: `closed-${i * 7}` } } : {}),
          });
          if (i % 2 === 0) tasks.turns.recordReport(`active-${i}`, { text: `Report ${i}.` });
          // Two restart notes, so the newest has to be the one the line shows.
          if (i % 5 === 0)
            for (const outcome of ["waiting", "stopped"])
              tasks.note(`active-${i}`, `After the app reopened: ${outcome}.`, {
                news: false,
                data: { restartOutcome: { reopenedAt: Date.now(), outcome } },
              });
        }
        for (let i = 0; i < 140; i += 1) {
          vi.setSystemTime(at - 24 * HOUR + i * 1000);
          seedTask(tasks, {
            id: `open-${i}`,
            title: `Queued work ${i}`,
            status: "queued",
            repoId: repoIds[i % 6],
            startPolicy: i % 3 === 0 ? "on-request" : "when-ready",
            ...(i % 5 === 0 && i > 0 ? { blockedBy: [`open-${i - 1}`] } : {}),
            ...(i % 10 === 3 ? { parentId: `active-${i % 16}` } : {}),
            ...(i % 4 === 0
              ? {
                  shape: {
                    kind: "implement",
                    basis: i % 8 === 0 ? `active-${i % 16}` : `closed-${i % 120}`,
                  },
                }
              : {}),
          });
          if (i % 8 === 0)
            tasks.capture.saveOrigin(`open-${i}`, {
              kind: "chose",
              cardId: `card-resolved-${i % 8}`,
              card: `Work ${i % 8} chose`,
              choice: "Build it",
            });
          if (i % 6 === 1)
            tasks.graph.insertLink(
              `open-${i}`,
              `active-${i % 16}`,
              "discovered-from",
              "crewmate",
              Date.now(),
            );
        }
        vi.setSystemTime(at - 3 * HOUR);
        for (let a = 0; a < 8; a += 1) {
          vi.setSystemTime(Date.now() + 60_000);
          tasks.capture.openAsk({ id: `ask-${a}`, text: `Please handle item ${a}.` });
          tasks.capture.attachAsk(`ask-${a}`, `active-${a}`, "tool:spawn_task");
          if (a % 2 === 0) tasks.capture.attachAsk(`ask-${a}`, `open-${a * 3}`, "tool:spawn_task");
          if (a % 3 === 0)
            tasks.capture.attachAsk(`ask-${a}`, `closed-${119 - a}`, "tool:steer_crewmate");
        }
        for (let r = 0; r < 8; r += 1) {
          cards.upsert(card(`card-resolved-${r}`, `active-${(r * 3) % 16}`, `Work ${r} chose`));
          cards.resolve(`card-resolved-${r}`, "merge");
        }
        vi.setSystemTime(at);
      }),
  });
  const cards = new CardStore(f.db);
  outsideCensus(() =>
    open.forEach((shown, c) => {
      cards.appendMessage({ cardId: shown.id, who: "captain", text: `What about item ${c}?` });
      if (c % 2 === 0)
        cards.appendMessage({ cardId: shown.id, who: "crewmate", text: `It is in item ${c}.` });
    }),
  );
  return f;
}

/** Builds the context as it was read before: each task alone, every list afresh. */
function aloneAndAfresh(tasks: TaskService, build: () => string): string {
  const spies = [
    vi.spyOn(tasks, "readAheadTaskFacts").mockImplementation(() => {}),
    vi.spyOn(TaskLinkStore.prototype, "prime").mockImplementation(() => {}),
    vi.spyOn(TaskReferenceStore.prototype, "prime").mockImplementation(() => {}),
    vi.spyOn(TaskStore.prototype, "primeHostRaised").mockImplementation(() => {}),
    vi.spyOn(TaskStore.prototype, "primeLiveChildren").mockImplementation(() => {}),
    // A stamp no kept list was taken at: every list is read again.
    vi.spyOn(KeptTaskRecords.prototype, "stamp").mockImplementation(() => Number.NaN),
    vi.spyOn(CardStore.prototype, "resolutionsOf").mockImplementation(function (
      this: CardStore,
      ids,
    ) {
      return new Map(
        ids.flatMap((id) => {
          const resolution = this.resolutionOf(id);
          return resolution ? [[id, resolution] as const] : [];
        }),
      );
    }),
    vi.spyOn(ProjectStore.prototype, "forRepos").mockImplementation(function (
      this: ProjectStore,
      ids,
    ) {
      return new Map(ids.map((id) => [id, this.forRepo(id)] as const));
    }),
  ];
  try {
    return build();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe("the first mate's context, read a statement per kind", () => {
  it("builds the text reading each task alone builds, on a record shaped like a real one", () => {
    const f = realShaped();
    const build = () => outsideCensus(() => f.agent.buildContextBlock());
    const batched = build();
    expect(batched).toContain("Running work 4");
    expect(batched).toBe(aloneAndAfresh(f.tasks, build));
    // A second build, with the lists kept from the first, still reads the same.
    expect(build()).toBe(batched);
  });

  it("drops a kept list as each kind of write moves it", () => {
    const f = realShaped();
    const cards = new CardStore(f.db);
    const build = () => outsideCensus(() => f.agent.buildContextBlock());
    const writes: [string, () => void][] = [
      [
        "a task filed",
        () => seedTask(f.tasks, { id: "new-1", title: "New work", status: "queued" }),
      ],
      ["a task started", () => f.tasks.starts.claimForDispatch("open-2")],
      [
        "a task closed",
        () => f.tasks.close("open-4", { status: "dropped", reason: "cancelled", actor: "captain" }),
      ],
      ["a report recorded", () => f.tasks.turns.recordReport("active-1", { text: "Halfway." })],
      [
        "a message opened",
        () => {
          f.tasks.capture.openAsk({ id: "ask-new", text: "And the docs?" });
          f.tasks.capture.attachAsk("ask-new", "active-3", "tool:spawn_task");
        },
      ],
      [
        "a choice made",
        () => {
          cards.upsert(card("card-late", "active-5", "Late choice"));
          cards.resolve("card-late", "merge");
        },
      ],
    ];
    build();
    for (const [what, write] of writes) {
      const before = build();
      outsideCensus(write);
      const kept = build();
      expect(kept, what).toBe(aloneAndAfresh(f.tasks, build));
      expect(kept, `${what} moves the text`).not.toBe(before);
    }
  });
});
