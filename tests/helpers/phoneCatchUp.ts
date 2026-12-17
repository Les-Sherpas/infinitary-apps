import type { Core } from "@core/index";
import { seedTask } from "@core/tasks/seedTask";

/**
 * What the test home lends the catch-up check's steps: its board task numbers, its away cards, its wait, and the phone's
 * held board read (`hold-board-read`), whose answer and the task board's pushes held with it each go on their own.
 */
export type CatchUpHome = {
  nextBoardTask: () => number;
  awayCards: string[];
  until: (predicate: () => boolean) => Promise<void>;
  heldBoard: () => { released: { resolve: () => void }; pushes?: () => void } | undefined;
};

/** The catch-up check's commands on the test home (`PhoneCatchUpTests`); undefined for any other command. */
export function phoneCatchUpCommands(core: Core, home: CatchUpHome) {
  const opened: string[] = [];
  return {
    async command(command: string): Promise<unknown> {
      switch (command) {
        case "POST catch-up-board":
          return openCatchUpBoard(core, opened);
        case "POST away-traffic":
          return awayTraffic(core, home);
        case "POST away-cleanup":
          for (const card of home.awayCards.splice(0))
            core.services.supervisor.closeCard(card, { kind: "firstmate" }, "Catch-up test");
          closeCatchUpBoard(core, opened);
          return { ok: true };
        case "POST board-task-pushed":
          home.heldBoard()?.pushes?.();
          return boardTaskPushed(core, home);
        // INF-14775: a change whose push stays held, then the held read answered alone, so the phone's board is read
        // at a version between two pushes.
        case "POST board-task-added":
          return { id: addBoardTask(core, home.nextBoardTask()) };
        case "POST board-read-answered":
          home.heldBoard()?.released.resolve();
          return { ok: true };
        default:
          return undefined;
      }
    },
  };
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? "null");

/**
 * The test home's `catch-up-board` (INF-6817 piece 2, `PhoneCatchUpTests`): a returning phone replays what it
 * missed only while the replay weighs no more than its reload, whose board is the light board it last read
 * (docs/connection.md, "Catching up"). On a short record `away-traffic`'s two whole card lists outweigh it. Opens
 * tasks until the light board outweighs the traffic, sized from the card list now since other checks' cards stay on
 * this home; `closeCatchUpBoard` closes them, so a later check's light board again holds only its own open work.
 */
export async function openCatchUpBoard(core: Core, opened: string[]) {
  const target = 4 * bytes(await core.dispatch("inf:cards:list", [])) + 64_000;
  const light = async () => bytes(await core.dispatch("inf:tasks:board", [{ closed: false }]));
  const rows = async () => (await core.dispatch("inf:tasks:board", [])).tasks.length;
  // The pages an earlier call opened and `closeCatchUpBoard` closed stay in the record, so a later call starts past them.
  let page = 0;
  while ((await light()) < target)
    for (let i = 0; i < 25; i++) {
      do page += 1;
      while (core.services.tasks.get(`phone-catch-up-board-${page}`));
      opened.push(
        seedTask(core.services.tasks, {
          id: `phone-catch-up-board-${page}`,
          title: `Log the harbour's tide marks and moorings for the season, page ${page}`,
          status: "queued",
          startPolicy: "on-request",
        }).id,
      );
    }
  return { tasks: opened.length, rows: await rows(), lightBytes: await light(), target };
}

export function closeCatchUpBoard(core: Core, opened: string[]): void {
  for (const id of opened.splice(0))
    core.services.tasks.close(id, { status: "done", reason: "finished", actor: "host" });
}

/**
 * The test home's `away-traffic` (INF-2773): what a phone misses while away, replayed at its return: board updates,
 * cards and a reaction. The board and the cards each go out on their own short timer, so each change waits for its
 * own push: six board updates and two card lists, never one coalesced update, and none the phone reads live.
 */
export async function awayTraffic(core: Core, home: CatchUpHome) {
  const pushed = new Set<string>();
  const cardsPushed = new Set<string>();
  const stopWatching = core.events.subscribe((channel, payload) => {
    const rows =
      channel === "inf:tasks:delta"
        ? (payload as { upserts: { id: string }[] }).upserts
        : channel === "inf:tasks"
          ? (payload as { tasks: { id: string }[] }).tasks
          : [];
    for (const row of rows) pushed.add(row.id);
    if (channel === "inf:cards")
      for (const card of payload as { id: string }[]) cardsPushed.add(card.id);
  });
  const ids: string[] = [];
  const cards: string[] = [];
  try {
    for (let i = 0; i < 6; i++) {
      const n = home.nextBoardTask();
      const id = seedTask(core.services.tasks, {
        id: `phone-board-${n}`,
        title: `Chart the harbour's ${n}th mooring`,
        status: "queued",
        startPolicy: "on-request",
      }).id;
      ids.push(id);
      await home.until(() => pushed.has(id));
    }
    for (const [n, title] of ["The pilot boat came in", "The tide turned"].entries()) {
      const card = core.services.supervisor.addFirstmateCard({
        id: `phone-away-${n}`,
        title,
        body: `<p>${title} while you were away.</p>`,
        actions: [],
      });
      cards.push(card);
      home.awayCards.push(card);
      await home.until(() => cardsPushed.has(card));
    }
  } finally {
    stopWatching();
  }
  core.events.emit("inf:event", { type: "firstmate_emote", emote: "salute" });
  return { ids, cards };
}

/**
 * The test home's `board-task-pushed` (INF-14706, `PhoneCatchUpTests`): lets go the pushes held with a held board read,
 * adds one queued task and answers once its change is pushed, naming the channel it went on. With the read held, the
 * change reaches the phone before the read answers, as one does while a large board's first read is still out.
 */
async function boardTaskPushed(core: Core, home: CatchUpHome) {
  const n = home.nextBoardTask();
  const id = `phone-board-${n}`;
  let channel: string | undefined;
  const stopWatching = core.events.subscribe((pushed, payload) => {
    const rows =
      pushed === "inf:tasks:delta"
        ? (payload as { upserts: { id: string }[] }).upserts
        : pushed === "inf:tasks"
          ? (payload as { tasks: { id: string }[] }).tasks
          : [];
    if (rows.some((row) => row.id === id)) channel ??= pushed;
  });
  try {
    addBoardTask(core, n);
    await home.until(() => channel !== undefined);
  } finally {
    stopWatching();
  }
  return { id, channel };
}

function addBoardTask(core: Core, n: number): string {
  return seedTask(core.services.tasks, {
    id: `phone-board-${n}`,
    title: `Chart the harbour's ${n}th mooring`,
    status: "queued",
    startPolicy: "on-request",
  }).id;
}
