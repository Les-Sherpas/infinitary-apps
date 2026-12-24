import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { DeviceView } from "@shared/devices";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import { beforeAll, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ANTIGRAVITY_TOKEN_FILE_NAME } from "../antigravity/antigravityFolder";
import { OutsideReads } from "../integrations";
import { startHomeSavedOutsideData } from "../integrations/homeSavedOutsideData";
import { appPathsFor } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { setAsideWordsOnWork } from "./outsideWordsSetAside";
import { homeSetAsideWords } from "./outsideWordsSetAsideHome";

/**
 * INF-17476: "Google content past its 30 days, content the person deletes
 * at once, and closed tasks' Antigravity sign-in files also go from the task
 * folders a move or join set aside under moved-away". Every folder here is
 * made up; the pass is the one the app composes, over a clock a test moves.
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const READ_AT = Date.UTC(2026, 8, 20, 16, 5);
const WORDS = "The invoice for the October shoot is attached.";
const LATER_WORDS = "Payment is due by November 4.";
const NOTE = outsideDataDeletedNote(GOOGLE_DATA_KEPT.what);
const TASK = "t-lena";

function put(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** A saved tool result holding Google's words, as Pi writes one. */
function answer(words: string, at: number): string {
  const text = fencedAnswer(words, { label: GOOGLE_DATA_FENCE, value: "0123456789abcdef", at });
  const message = { role: "toolResult", toolCallId: "call-1", content: [{ type: "text", text }] };
  return `${JSON.stringify({ type: "message", timestamp: new Date(at).toISOString(), message })}\n`;
}

const REPLY = `${JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "I answered Lena." }] } })}\n`;

/** Each place a move's folder holds a task's, with where that task's conversation is saved. */
const PLACES = ["crewmates", "made-since/crewmates", "handed-over/crewmates", "work/tasks"];

/** One conversation of `task` in each place of `move` under the main data folder, holding Google's words. */
function setAside(homeData: string, words = answer(WORDS, READ_AT) + REPLY, task = TASK): string[] {
  return PLACES.map((place) =>
    put(join(homeData, "moved-away", "joined-1", place, task, "sessions", "s1.jsonl"), words),
  );
}

const holding = (files: readonly string[], words: string) =>
  files.map((file) => readFileSync(file, "utf8").includes(words));
const ALL = PLACES.map(() => true);
const NONE = PLACES.map(() => false);

let tasks: TaskService;
beforeAll(() => {
  tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
  seedTask(tasks, { id: TASK, title: "Answer Lena", status: "cancelled" });
});

/** A computer that runs work for the home: its work run's answer, whether it is in reach, and what it was asked. */
function computer(id: string) {
  const homeData = join(scratchDir("infinitary-set-aside-computer-"), "userData");
  mkdirSync(join(homeData, "work"), { recursive: true });
  return {
    id,
    homeData,
    answer: setAsideWordsOnWork(join(homeData, "work"), () => {}),
    inReach: true,
    changes: ["set-aside-words"],
    asked: 0,
  };
}

function home(computers: ReturnType<typeof computer>[] = []) {
  const paths = appPathsFor(join(scratchDir("infinitary-set-aside-home-"), "userData"));
  const clock = { now: READ_AT + DAY };
  const outsideReads = new OutsideReads(paths.integrationsDir);
  let tick: () => unknown = () => {};
  const at = (id: string) => computers.find((each) => each.id === id);
  const start = () =>
    startHomeSavedOutsideData({
      paths,
      outsideReads,
      tasks,
      integrations: {
        kept: () => [{ label: GOOGLE_DATA_FENCE, ...GOOGLE_DATA_KEPT }],
        legacyCalls: () => [],
      },
      claudeLoginFolders: () => [],
      settings: { getFirstmateClaudeSession: () => null },
      firstmate: {
        conversationBusy: () => false,
        releaseConversation: async () => true,
        conversationHeld: () => false,
      },
      supervisor: {
        sessions: {
          conversationBusy: () => false,
          releaseConversation: async () => true,
          conversationHeld: () => false,
        },
      },
      placed: { deleteOutside: async () => "gone" },
      setAside: homeSetAsideWords(
        paths.userData,
        {
          inReach: (id) => at(id)?.inReach ?? false,
          version: (id) => ({ contract: "1.0.0", takesWork: true, changes: at(id)?.changes }),
          ask: async (id, _channel, args) => {
            const asked = at(id);
            if (!asked) throw new Error("No such computer.");
            asked.asked += 1;
            return asked.answer(args);
          },
        },
        {
          list: () =>
            computers.map(({ id }): Pick<DeviceView, "id" | "kind"> => ({ id, kind: "work" })),
        },
        () => clock.now,
      ),
      scheduleStore: { rewriteRuns: () => 0 },
      inbox: { rewritePending: () => 0 },
      panelOutside: { sweep: () => 0, deleteAll: () => 0 },
      ticker: {
        now: () => clock.now,
        register: (_name: string, _every: number, run: () => unknown) => {
          tick = run;
        },
      },
    } as unknown as Parameters<typeof startHomeSavedOutsideData>[0]);
  const saved = start();
  return {
    homeData: paths.userData,
    clock,
    outsideReads,
    saved,
    /** The app quit and started again. */
    restart: start,
    /** The minute's pass, to its end. */
    tick: async () => void (await tick()),
  };
}

describe("Google content in the task folders a move set aside on the first mate's computer", () => {
  it("goes from every place 30 days after it was read, and what was read later stays until its own 30 days", async () => {
    const at = home();
    const files = setAside(
      at.homeData,
      answer(WORDS, READ_AT) + REPLY + answer(LATER_WORDS, READ_AT + 10 * DAY),
    );
    const written = new Date(READ_AT + 10 * DAY);
    for (const file of files) utimesSync(file, written, written);

    at.clock.now = READ_AT + 30 * DAY - HOUR;
    await at.tick();
    expect(holding(files, WORDS)).toEqual(ALL);

    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    expect(holding(files, WORDS)).toEqual(NONE);
    expect(holding(files, NOTE)).toEqual(ALL);
    expect(holding(files, LATER_WORDS)).toEqual(ALL);
    expect(holding(files, "I answered Lena.")).toEqual(ALL);
    // A conversation's copies are told apart by when each was written last.
    expect(files.map((file) => statSync(file).mtimeMs)).toEqual(files.map(() => written.getTime()));

    at.restart();
    at.clock.now = READ_AT + 40 * DAY;
    await at.tick();
    expect(holding(files, LATER_WORDS)).toEqual(NONE);
    expect(holding(files, "I answered Lena.")).toEqual(ALL);
  });

  it("goes at once when the person deletes it, and counts each conversation once", async () => {
    const at = home();
    const files = [...setAside(at.homeData), ...setAside(at.homeData, undefined, "t-unknown")];
    expect(await at.saved.deleteNow()).toEqual({ conversations: 2, waiting: 0 });
    expect(files.filter((file) => readFileSync(file, "utf8").includes(WORDS))).toEqual([]);
    expect(await at.saved.deleteNow()).toEqual({ conversations: 0, waiting: 0 });
  });

  it("goes from the answers kept for a task that ran on another computer", async () => {
    const at = home();
    const calls = put(
      join(at.homeData, "moved-away/joined-1/crewmates", TASK, "placed/calls.jsonl"),
      answer(WORDS, READ_AT),
    );
    await at.saved.deleteNow();
    expect(holding([calls], WORDS)).toEqual([false]);
    expect(holding([calls], NOTE)).toEqual([true]);
  });

  it("takes the files saved from Google with it and leaves the files a person handed over", async () => {
    const at = home();
    const named = "0123456789abcdef-invoice-2214.pdf";
    const noted = "fedcba9876543210-shoot.pdf";
    const handedOver = "00112233445566aa-brief.pdf";
    const path = `/tasks/${TASK}/temp/handover/${named}`;
    setAside(at.homeData, answer(JSON.stringify({ path }), READ_AT));
    // Its copy of the conversation ends before the answer that saved it: the ledger alone names it.
    at.outsideReads.saved(TASK, noted, GOOGLE_DATA_FENCE, READ_AT);
    const folders = PLACES.map((place) =>
      join(at.homeData, "moved-away/joined-1", place, TASK, "temp/handover"),
    );
    for (const folder of folders)
      for (const file of [named, noted, handedOver]) put(join(folder, file), "made-up bytes");

    at.clock.now = READ_AT + 29 * DAY;
    await at.tick();
    expect(folders.map((folder) => readdirSync(folder).length)).toEqual(PLACES.map(() => 3));

    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    expect(folders.map((folder) => readdirSync(folder))).toEqual(PLACES.map(() => [handedOver]));
  });

  it("goes from a folder that changed or was set aside since the last pass", async () => {
    const at = home();
    const [first] = setAside(at.homeData, REPLY);
    await at.tick();
    put(first ?? "", REPLY + answer(WORDS, READ_AT));
    const second = put(
      join(at.homeData, "moved-away/move-2/crewmates", TASK, "sessions/s1.jsonl"),
      answer(WORDS, READ_AT),
    );
    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    expect(holding([first ?? "", second], WORDS)).toEqual([false, false]);
  });

  it("never brings back a folder that was removed", async () => {
    const at = home();
    setAside(at.homeData);
    await at.tick();
    rmSync(join(at.homeData, "moved-away/joined-1"), { recursive: true });
    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    await at.saved.deleteNow();
    expect(existsSync(join(at.homeData, "moved-away/joined-1"))).toBe(false);
  });
});

describe("Google content in the task folders set aside on a computer the first mate left", () => {
  it("goes there 30 days after it was read", async () => {
    const left = computer("macbook");
    const files = setAside(left.homeData);
    const at = home([left]);
    at.clock.now = READ_AT + 29 * DAY;
    await at.tick();
    expect(holding(files, WORDS)).toEqual(ALL);
    at.clock.now = READ_AT + 30 * DAY;
    await at.tick();
    expect(holding(files, WORDS)).toEqual(NONE);
    expect(holding(files, NOTE)).toEqual(ALL);
  });

  it("goes at the person's delete there too, or once that computer is back in reach", async () => {
    const left = computer("macbook");
    const away = computer("mini");
    const files = setAside(left.homeData);
    const later = setAside(away.homeData);
    const at = home([left, away]);
    // Both were asked within the hour, before one went out of reach.
    await at.tick();
    away.inReach = false;
    expect(await at.saved.deleteNow()).toEqual({ conversations: 1, waiting: 0 });
    expect(holding(files, WORDS)).toEqual(NONE);
    expect(holding(later, WORDS)).toEqual(ALL);

    away.inReach = true;
    at.clock.now += 60_000;
    await at.tick();
    expect(holding(later, WORDS)).toEqual(NONE);
  });

  it("is asked for once an hour, and never of a computer without the change", async () => {
    const left = computer("macbook");
    const older = computer("older");
    older.changes = [];
    const at = home([left, older]);
    await at.tick();
    at.clock.now += HOUR - 60_000;
    await at.tick();
    expect(left.asked).toBe(1);
    at.clock.now += 60_000;
    await at.tick();
    expect(left.asked).toBe(2);
    expect(older.asked).toBe(0);
  });

  it("is left to the first mate that lives there now", async () => {
    const left = computer("macbook");
    const files = setAside(left.homeData);
    put(join(left.homeData, "firstmate.db"), "");
    const at = home([left]);
    expect(await at.saved.deleteNow()).toEqual({ conversations: 0, waiting: 0 });
    expect(holding(files, WORDS)).toEqual(ALL);
  });
});

describe("the Antigravity sign-in in a set-aside task folder", () => {
  function signIns(homeData: string) {
    const programs = PLACES.map((place) =>
      join(homeData, "moved-away/joined-1", place, TASK, "sessions/antigravity/antigravity-cli"),
    );
    for (const program of programs) {
      put(join(program, ANTIGRAVITY_TOKEN_FILE_NAME), "made-up token");
      put(join(program, "conversations/c1.pb"), "conversation");
    }
    return () => programs.map((program) => readdirSync(program));
  }

  it("goes as the first mate's app starts, and the rest of the record stays", async () => {
    const at = home();
    const left = signIns(at.homeData);
    at.restart();
    await expect.poll(left).toEqual(PLACES.map(() => ["conversations"]));
  });

  it("goes as the work run starts on a computer the first mate left, unless a first mate lives there", async () => {
    const away = join(scratchDir("infinitary-set-aside-computer-"), "userData");
    const left = signIns(away);
    const lived = join(scratchDir("infinitary-set-aside-computer-"), "userData");
    const stays = signIns(lived);
    put(join(lived, "firstmate.db"), "");
    setAsideWordsOnWork(join(lived, "work"), () => {});
    setAsideWordsOnWork(join(away, "work"), () => {});
    await expect.poll(left).toEqual(PLACES.map(() => ["conversations"]));
    expect(stays()).toEqual(PLACES.map(() => [ANTIGRAVITY_TOKEN_FILE_NAME, "conversations"]));
  });

  it("is never reached through a linked folder", async () => {
    const at = home();
    const account = scratchDir("infinitary-set-aside-account-");
    const token = put(
      join(account, "sessions/antigravity/antigravity-cli", ANTIGRAVITY_TOKEN_FILE_NAME),
      "made-up token",
    );
    const left = signIns(at.homeData);
    symlinkSync(account, join(at.homeData, "moved-away/joined-1/crewmates/linked"), "dir");
    at.restart();
    await expect.poll(left).toEqual(PLACES.map(() => ["conversations"]));
    expect(existsSync(token)).toBe(true);
  });
});
