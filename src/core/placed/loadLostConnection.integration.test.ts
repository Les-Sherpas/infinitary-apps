import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AXI_ADDRESS_ENV, AxiChannel, type TaskShell } from "../axi/channel";
import { hostEnv } from "../hostEnv";
import { forkChildProcess } from "../sql/forkChildProcess";
import { LoadLine } from "./loadLine";

// INF-17304: 13 of one task's 15 waiting runs ended, one after 79 minutes in line, each the first
// time curl could not reach the app (exits 7, 55 and 56) while the app went on answering others.
// Intent, its goal: a run waiting in line keeps waiting through a brief loss of its connection,
// and ends only when its task's key is refused or the app stays away.
vi.setConfig({ testTimeout: 40_000 });

const bin = resolve(__dirname, "../../../resources/axi-bin");
const undo: (() => void)[] = [];
let entry: string;
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
});

type Run = { output: () => string; errors: () => string; ended: Promise<number | null> };
function run(program: string, argv: string[], env: NodeJS.ProcessEnv): Run {
  const child = spawn(program, argv, {
    cwd: scratchDir("load-lost-cwd-"),
    env: hostEnv({ INFINITARY_LOAD_HOLD: "", ...env }),
    stdio: ["ignore", "pipe", "pipe"],
  });
  undo.push(() => {
    if (child.exitCode === null) child.kill("SIGTERM");
  });
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    errors += chunk;
  });
  return {
    output: () => output,
    errors: () => errors,
    ended: once(child, "close").then(([code]) => code as number | null),
  };
}
const declared = ["run", "--processors", "4", "--memory-mib", "4096", "--"];

// The ordinary-use Mac reading recorded by SCR-380 (loadLine.integration.test.ts).
const reading: ResourceObservation = {
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 250,
  cpu: { logicalCpus: 10, idleFraction: 0.77 },
  memory: {
    totalBytes: 25_165_824 * 1024,
    freeBytes: 356_672 * 1024,
    purgeableBytes: 335_184 * 1024,
    fileBackedBytes: 6_852_624 * 1024,
  },
};

/** The way between the launcher and the app's port, which the test closes and opens again. */
async function road(to: string): Promise<{ address: string; cut: () => void; mend: () => void }> {
  const server: Server = createServer((asked, answer) => {
    const onward = request(
      `http://${to}${asked.url}`,
      { method: asked.method, headers: { ...asked.headers, host: to } },
      (reply) => {
        answer.writeHead(reply.statusCode ?? 0, reply.headers);
        reply.pipe(answer);
      },
    );
    onward.on("error", () => answer.destroy());
    answer.on("close", () => onward.destroy());
    asked.pipe(onward);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const cut = () => {
    server.close();
    server.closeAllConnections();
  };
  undo.push(cut);
  return { address: `127.0.0.1:${port}`, cut, mend: () => server.listen(port, "127.0.0.1") };
}

/**
 * Fixture: real wrappers, launcher, curl, task channel and line, with only the way to the app's
 * port between them the test's own; closing it cuts the held claim and refuses the next ones.
 * Failure: a cut ends the run, loses its place, starts its program before the app says so, or a
 * run whose key went while it was cut off waits on.
 */
it("keeps a waiting run through a lost connection, and ends one whose key went meanwhile", async () => {
  const dir = scratchDir("load-lost-");
  const line = new LoadLine({ stateFile: join(dir, "load.json"), now: () => 0 });
  undo.push(() => line.dispose());
  line.observe({ ...reading, memory: { ...reading.memory, memoryPressure: "warning" } }, null);
  const channel = await AxiChannel.open({
    spawner: forkChildProcess(entry),
    binDir: bin,
    version: "9.9.9-test",
    keysDir: join(dir, "keys"),
  });
  undo.push(() => channel.close());
  const way = await road(channel.address);
  const start = (task: string): Run => {
    const shell: TaskShell = channel.grant(task, { load: line.forTask(task) });
    return run(
      join(bin, "infinitary-load-axi"),
      [...declared, process.execPath, "-e", `console.log("${task} ran")`],
      { ...shell.env, [AXI_ADDRESS_ENV]: way.address },
    );
  };
  const kept = start("kept");
  await expect.poll(kept.errors).toContain("reason: pressure");
  const closed = start("closed");
  await expect.poll(closed.errors).toContain("reason: pressure");
  const place = line.snapshot().runs.find((held) => held.taskId === "kept")?.id;

  way.cut();
  await expect.poll(kept.errors, { timeout: 10_000 }).toContain("lost its connection");
  await expect.poll(closed.errors, { timeout: 10_000 }).toContain("lost its connection");
  channel.revoke("closed");
  expect(await closed.ended).toBe(1);
  expect(closed.output()).toBe("");
  // Room comes while the run cannot hear of it: only the app's own answer may start it.
  line.observe(reading, null);
  expect(kept.output()).toBe("");
  expect(line.snapshot().runs.find((held) => held.taskId === "kept")?.id).toBe(place);

  way.mend();
  expect(await kept.ended).toBe(0);
  expect(kept.output()).toBe("kept ran\n");
  expect(kept.errors().match(/lost its connection/g)).toHaveLength(1);
  console.info(
    "Lost connection proof",
    JSON.stringify({ kept: kept.errors(), closed: closed.errors() }),
  );
});

/**
 * What the app and launcher answer a claim, one letter each: a wait, a lost connection, a
 * timeout, a refused key and a start.
 */
const ANSWERS = {
  W: "state: waiting\nahead: 1\nreason: room\nretrySeconds: 2",
  L: "error: infinitary-load-axi could not reach Infinitary: curl: (7) Failed to connect\ncode: CLAIM_UNREACHED",
  T: "error: The load request timed out; the same operation can ask again.\ncode: CLAIM_UNAVAILABLE",
  K: "error: This shell's key names no task this app is running\ncode: NO_CHANNEL",
  R: "state: running\nhold: stand-in",
} as const;

/**
 * Fixture: the real wrapper and native supervisor behind a launcher that gives the answers a
 * case lists, and a `sleep` that skips only the two-second cadence between claims.
 */
function answering(): (
  answers: string,
) => Promise<{ code: number | null; ran: string; unasked: string; errors: string }> {
  const dir = scratchDir("load-lost-answers-");
  const packaged = join(dir, "resources/axi-bin");
  mkdirSync(packaged, { recursive: true });
  mkdirSync(join(dir, "resources/load-bin"));
  cpSync(join(bin, "infinitary-load-run"), join(packaged, "infinitary-load-run"));
  cpSync(
    resolve(bin, "../../vendor/load-bin/infinitary-load-supervisor"),
    join(dir, "resources/load-bin/infinitary-load-supervisor"),
  );
  const cases = Object.entries(ANSWERS)
    .map(([letter, words]) => {
      const code = letter === "W" || letter === "R" ? 0 : 1;
      return `${letter}) printf '%s\\n' '${words.replaceAll("'", `'"'"'`)}'; exit ${code} ;;`;
    })
    .join("\n");
  writeFileSync(
    join(packaged, "infinitary-load-axi"),
    `#!/bin/sh
[ "$1" = claim ] || exit 0
IFS= read -r left < "$STAND_IN_ANSWERS"
printf '%s\\n' "\${left#?}" > "$STAND_IN_ANSWERS"
case \${left%"\${left#?}"} in
${cases}
esac
`,
    { mode: 0o755 },
  );
  // Bash reads this file as it starts, the wrapper's own children included. A stand-in on the
  // search path would never be found: hostEnv sets PATH over any a caller names.
  const cadence = join(dir, "cadence");
  writeFileSync(cadence, 'sleep() { [ "$1" = 2 ] || command sleep "$1"; }\n');
  let count = 0;
  return async (answers) => {
    count += 1;
    const file = join(dir, `answers-${count}`);
    writeFileSync(file, `${answers}\n`);
    const wrapper = run(
      "/bin/bash",
      [join(packaged, "infinitary-load-run"), ...declared, "/bin/echo", "ran"],
      { STAND_IN_ANSWERS: file, BASH_ENV: cadence },
    );
    const code = await wrapper.ended;
    const unasked = readFileSync(file, "utf8").trim();
    return { code, ran: wrapper.output(), unasked, errors: wrapper.errors() };
  };
}

describe("a waiting run's claims, in every order of answers", () => {
  // Formal verification, bounded: a run in line starts its program once and only on an answer
  // that says so, ends when its key is refused, and ends for nothing short of that but an app
  // that stays away, whatever waits, lost connections and timeouts come before.
  it("starts only on a start and ends only on a refused key, after up to four other answers", async () => {
    const ask = answering();
    const orders = [""];
    for (const order of orders)
      if (order.length < 4) orders.push(...["W", "L", "T"].map((answer) => order + answer));
    // The first claim is answered, or times out while the app may still finish it: either way
    // the run can hold a place.
    const cases = ["W", "T"].flatMap((first) =>
      orders.flatMap((order) => [`${first}${order}R`, `${first}${order}K`]),
    );
    expect(cases).toHaveLength(2 * 2 * (1 + 3 + 9 + 27 + 81));
    const wrong: unknown[] = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let mine = next++; mine < cases.length; mine = next++) {
          const answers = cases[mine] ?? "";
          const { code, ran, unasked } = await ask(answers);
          const starts = answers.endsWith("R");
          if (code !== (starts ? 0 : 1) || ran !== (starts ? "ran\n" : "") || unasked !== "")
            wrong.push({ answers, code, ran, unasked });
        }
      }),
    );
    expect(wrong).toEqual([]);
  });

  // The limit is 150 lost claims in a row, about five minutes at the two-second cadence.
  it("ends once the app stays away for 150 claims in a row, and counts afresh after any answer", async () => {
    const ask = answering();
    const away = "L".repeat(149);
    const [back, answered, timed, gone, never] = await Promise.all(
      [`W${away}R`, `W${away}W${away}R`, `W${away}T${away}R`, `W${away}LR`, "LR"].map(ask),
    );
    for (const run of [back, answered, timed]) expect(run).toMatchObject({ code: 0, ran: "ran\n" });
    expect(gone).toMatchObject({ code: 1, ran: "", unasked: "R" });
    expect(gone?.errors).toContain("its program never started");
    // A run that loses its very first claim has waited for nothing yet, so it says so at once.
    expect(never).toMatchObject({ code: 1, ran: "", unasked: "R" });
  });
});
