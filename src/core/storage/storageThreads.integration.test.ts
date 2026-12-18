import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { REPO_ROOT } from "../../../scripts/moduleRunner.ts";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";

// INF-15295: the phone check's parts that ran a crewmate passed their tests
// and then never ended, until their deadline ended them, because the
// database thread and the transcript copy thread each kept their plain Node
// process alive. A process that used either thread ends on its own once its
// last ask is answered, and not before: its answer is printed first.

/** The completion journal's outbox, as `src/core/storage/sqliteThread.test.ts` opens it. */
const OUTBOX =
  "PRAGMA journal_mode = WAL; CREATE TABLE outbox (stream TEXT, sequence INTEGER, fact TEXT, PRIMARY KEY (stream, sequence));";

/**
 * Runs `work` in a Node process of its own, after loading `module` through
 * the module runner, once nothing else keeps the process alive (Node's
 * `beforeExit`, after the runner's own last handles ended), so only the
 * thread it starts can keep the process alive while it answers. `work`
 * names the module's exports `thread`, and what it prints is the process's
 * output. The script is a file, as the phone check's are:
 * `--input-type=module` would reach the threads' evaluated source too, where
 * it has no `require`.
 */
function runAlone(module: string, work: string) {
  const script = join(scratchDir("infinitary-storage-thread-run-"), "run.mjs");
  writeFileSync(
    script,
    `const { openModuleRunner } = await import(${JSON.stringify(pathToFileURL(join(REPO_ROOT, "scripts/moduleRunner.ts")).href)});
const runner = await openModuleRunner();
const thread = await runner.import(${JSON.stringify(join(REPO_ROOT, module))});
await runner.close();
process.once("beforeExit", async () => {
${work}
});
`,
  );
  const child = spawn(process.execPath, [script], {
    env: hostEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  });
  onTestFinished(() => {
    child.kill("SIGKILL");
  });
  const ran = { output: "", errors: "", ended: undefined as unknown };
  child.stdout.on("data", (part) => {
    ran.output += part;
  });
  child.stderr.on("data", (part) => {
    ran.errors += part;
  });
  child.once("exit", (code, signal) => {
    ran.ended = { code, signal };
  });
  return ran;
}

describe("a plain Node process that used a storage thread", () => {
  it("ends on its own once the database thread answered its last ask", async () => {
    const database = join(scratchDir("infinitary-sqlite-thread-end-"), "completions.sqlite");
    const kept = {
      stream: "5b0c7a52-3d4e-4f60-8a71-92b3c4d5e6f7.jsonl",
      sequence: 1,
      fact: JSON.stringify({
        type: "tool_observation",
        stream: "5b0c7a52-3d4e-4f60-8a71-92b3c4d5e6f7.jsonl",
        sequence: 1,
        source: "claude",
        at: 1797615290000,
        fact: {
          kind: "completed",
          callId: "toolu_01Count",
          toolName: "Bash",
          operation: "run",
          result: "ok",
        },
      }),
    };
    const ran = runAlone(
      "src/core/storage/sqliteThread.ts",
      `const database = thread.sqliteThread();
const handle = await database.open(${JSON.stringify(database)}, ${JSON.stringify(OUTBOX)});
await database.write(handle, [["INSERT INTO outbox VALUES (?, ?, ?)", ...${JSON.stringify(Object.values(kept))}]]);
console.log(JSON.stringify(await database.all(handle, "SELECT stream, sequence, fact FROM outbox")));`,
    );
    await vi.waitFor(() => expect(ran.ended, "the process never ended on its own").toBeDefined());
    expect({ ended: ran.ended, errors: ran.errors }).toEqual({
      ended: { code: 0, signal: null },
      errors: "",
    });
    expect(ran.output).toBe(`${JSON.stringify([kept])}\n`);
  });

  it("ends on its own once the copy thread answered its last pass", async () => {
    const dir = scratchDir("infinitary-copy-thread-end-");
    const source = join(dir, "client.jsonl");
    const copy = join(dir, "copy.jsonl");
    const transcript = `${JSON.stringify({
      type: "assistant",
      uuid: "7a2e3d4c-1b0f-4e9d-8c7b-2f3a4b5c6d7e",
      timestamp: "2026-12-18T17:34:05.480Z",
      sessionId: "5b0c7a52-3d4e-4f60-8a71-92b3c4d5e6f7",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "The record holds 8 tasks." }],
      },
    })}\n`;
    writeFileSync(source, transcript);
    const ran = runAlone(
      "src/core/storage/sessionCopyThread.ts",
      `console.log(JSON.stringify(await thread.sessionCopyThread().pass(${JSON.stringify(source)}, ${JSON.stringify(copy)})));`,
    );
    await vi.waitFor(() => expect(ran.ended, "the process never ended on its own").toBeDefined());
    expect({ ended: ran.ended, errors: ran.errors }).toEqual({
      ended: { code: 0, signal: null },
      errors: "",
    });
    expect(ran.output).toBe(`{"kind":"copied","bytes":${Buffer.byteLength(transcript)}}\n`);
    expect(readFileSync(copy, "utf8")).toBe(transcript);
  });
});
