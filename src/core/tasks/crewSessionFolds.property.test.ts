import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { SessionFollower } from "../storage/sessionReader";
import type { TaskEvent } from "../storage/taskEventStore";
import type { TaskRecord } from "../storage/taskRecords";
import { CrewTranscripts, captainSentWords } from "./crewTranscript";
import { CrewTurnSpans, turnSpansOf } from "./crewTurnSpans";

/**
 * A task's turns and its captain's lines are followed through folds that
 * keep a few facts of each session (INF-17326, from INF-17279's count of
 * stalls that read whole conversations again). The rule checked here, for
 * every generated task: however its sessions' lines arrive between reads,
 * the turns equal those of the whole
 * sessions, and the captain's words equal those of the whole transcript. A
 * last line still being written counts in neither.
 */

const SEED = 17326;
const CASES = 150;
const T0 = Date.parse("2026-12-01T17:00:00.000Z");
const WORKTREE = "/work/harbour";

type Line = Record<string, unknown>;

/** A small deterministic generator (mulberry32), so every run tries the same cases. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    below: (n: number) => Math.floor(next() * n),
    chance: (p: number) => next() < p,
  };
}
type Random = ReturnType<typeof generator>;

/** One session's lines as its client writes them, each prompt carrying a steer's words or the app's. */
function sessionLines(random: Random, name: string, from: number, words: string[]): Line[] {
  const claude = random.chance(0.6);
  const lines: Line[] = [];
  let clock = from;
  let count = 0;
  // Prompts are often stamped when they were queued, before the line ahead of them.
  const at = (back = false) => {
    clock += random.below(4) * 1000;
    return new Date(back ? clock - random.below(9) * 1000 : clock).toISOString();
  };
  const id = () => {
    count += 1;
    return `${name}-${count}`;
  };
  const line = (type: string, message: Line, extra: Line = {}, back = false): Line =>
    claude
      ? { type, sessionId: name, uuid: id(), timestamp: at(back), message, ...extra }
      : { type: "message", id: id(), timestamp: at(back), message };
  if (!claude) lines.push({ type: "session", version: 3, id: name, timestamp: at() });
  const prompt = () => {
    const text = random.chance(0.6)
      ? (words[random.below(words.length)] as string)
      : random.chance(0.2)
        ? "[Request interrupted by user]"
        : `Check ${random.below(9)} passed.`;
    if (claude && random.chance(0.4))
      lines.push({
        type: "attachment",
        sessionId: name,
        uuid: id(),
        timestamp: at(true),
        attachment: {
          type: "queued_command",
          source_uuid: id(),
          prompt: text,
          ...(random.chance(0.3) ? { commandMode: "task-notification" } : {}),
        },
      });
    else lines.push(line("user", { role: "user", content: text }, {}, true));
  };
  prompt();
  for (let turn = 2 + random.below(12); turn > 0; turn -= 1) {
    if (random.chance(0.35)) {
      prompt();
      continue;
    }
    if (random.chance(0.1)) {
      lines.push(
        claude
          ? line("user", { role: "user", content: "So far." }, { isCompactSummary: true })
          : { type: "compaction", id: id(), timestamp: at(), summary: "So far." },
      );
      continue;
    }
    const call = id();
    const thought = { type: "thinking", thinking: "The tide first." };
    const said = { type: "text", text: random.chance(0.8) ? "Reading the survey." : " " };
    if (claude) {
      // One line per block of one message, its calls' results between them.
      const message = id();
      const block = (content: Line) =>
        lines.push(line("assistant", { id: message, role: "assistant", content: [content] }));
      if (random.chance(0.5)) block(thought);
      if (random.chance(0.6)) block(said);
      if (random.chance(0.6)) {
        block({ type: "tool_use", id: call, name: "Bash", input: { command: "ls" } });
        lines.push(
          line("user", {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: call, content: "charts" }],
          }),
        );
        if (random.chance(0.4)) block(said);
      }
      if (random.chance(0.2))
        lines.push(line("user", { role: "user", content: "Aside." }, { isSidechain: true }));
    } else {
      const toolCall = { type: "toolCall", id: call, name: "bash", arguments: { command: "ls" } };
      lines.push(line("", { role: "assistant", content: [thought, said, toolCall] }));
      lines.push(
        line("", { role: "toolResult", toolCallId: call, content: [{ type: "text", text: "ok" }] }),
      );
    }
  }
  return lines;
}

/** Lines the captain sent, some whose reads the record noted, some held for later, some reworded on the way. */
function steersOf(random: Random, words: string[]): TaskEvent[] {
  return words.map((text, index) => ({
    id: index + 1,
    taskId: "harbour",
    at: T0 + random.below(45) * 1000,
    actor: random.chance(0.75) ? "captain" : "firstmate",
    kind: "steered",
    text,
    data: {
      via: "crewmate-tab",
      outcome: random.chance(0.3) ? "queued-next-turn" : "mid-turn",
      // No read noted yet, or one noted on an input its session does not hold.
      ...(random.chance(0.5) ? { prompts: random.chance(0.5) ? [] : ["*@elsewhere"] } : {}),
    },
    ref: null,
    feed: false,
  }));
}

describe("a crewmate's sessions followed through folds", () => {
  it(`answers as the whole sessions do, however their lines arrive (${CASES} cases, seed ${SEED})`, async () => {
    const root = scratchDir("infinitary-crew-folds-");
    const seen = { turns: 0, words: 0, restarts: 0 };
    for (let index = 0; index < CASES; index += 1) {
      const random = generator(SEED + index);
      const dirOf = (id: string) => join(root, `${index}`, id, "sessions");
      const dir = dirOf("harbour");
      mkdirSync(dir, { recursive: true });
      const task = { id: "harbour", worktreeDir: WORKTREE } as TaskRecord;
      const words = Array.from(
        { length: 2 + random.below(4) },
        (_, n) => `Sound berth ${n} again.`,
      );
      const steers = steersOf(random, words);
      const files = Array.from({ length: 1 + random.below(3) }, (_, n) => {
        const lines = sessionLines(random, `s${n}`, T0 + n * random.below(30) * 1000, words);
        return {
          path: join(dir, `s${n}.jsonl`),
          text: lines.map((entry) => `${JSON.stringify(entry)}\n`).join(""),
          written: 0,
        };
      });
      const followed = new CrewTranscripts({ recordDirOf: dirOf });
      const turns = new CrewTurnSpans((record) => followed.sessions(record));
      let known = steers;
      let closed = false;
      while (files.some((file) => file.written < file.text.length)) {
        for (const file of files) {
          // Any cut, a torn line included.
          const to = Math.min(file.text.length, file.written + random.below(900));
          if (to > file.written) appendFileSync(file.path, file.text.slice(file.written, to));
          file.written = to;
        }
        const again = files[0];
        if (again && again.written > 0 && random.chance(0.08)) {
          // Written again whole under another inode, as a scrub of outside data does.
          writeFileSync(`${again.path}.next`, again.text.slice(0, again.written));
          renameSync(`${again.path}.next`, again.path);
          seen.restarts += 1;
        }
        if (random.chance(0.3)) await followed.turnsAhead(task);
        // The record stands still between most reads, as while a crewmate only works.
        if (random.chance(0.25)) {
          known = steers.slice(0, random.below(steers.length + 1));
          closed = random.chance(0.2);
        }
        const written = files.filter((file) => file.written > 0);
        const wholeTurns = written
          .flatMap((file) => turnSpansOf(new SessionFollower(file.path).read().entries))
          .sort((a, b) => a.from - b.from);
        const wholeWords = captainSentWords(
          new CrewTranscripts({ recordDirOf: dirOf }).of(task, known, closed).lines,
        );
        expect(turns.of(task), `turns of case ${index}`).toEqual(wholeTurns);
        expect(followed.captainSent(task, known, closed), `words of case ${index}`).toEqual(
          wholeWords,
        );
        seen.turns += wholeTurns.length;
        seen.words += wholeWords.length;
      }
    }
    // The generator reaches what the rule is about.
    expect(Math.min(seen.turns, seen.words)).toBeGreaterThan(CASES);
    expect(seen.restarts).toBeGreaterThan(5);
  });
});
