import { execFile } from "node:child_process";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { AXI_BIN, leaveTaskShell } from "../scripts/evals/caseChannel";
import { type RunningAppStandIn, runningAppStandIn } from "./helpers/runningAppStandIn";
import { scratchDir } from "./helpers/scratchDirs";

// INF-15567: an evaluation's cases must never show cards to the captain or close their parent task.
// Rule: while a live evaluation runs, no task command and no `infinitary-axi` a program it starts
// runs reaches the running app, whichever names the shell that started the run carries its task
// channel under and wherever that shell's door to the app is found. Bounded check: every
// combination of the launcher's channel names (each of address and key under none, the Infinitary
// name, Firstmate 3000's or both) and the four ways its door is found (`INFINITARY_DATA`, the old
// inbox folder, both, or neither and the home folder's), run through the real launcher.
describe("the shell a live evaluation starts from", { timeout: 30_000 }, () => {
  let app: RunningAppStandIn | undefined;
  afterAll(async () => {
    await app?.close();
  });

  const run = (line: string, env: NodeJS.ProcessEnv) =>
    new Promise<string>((done) => {
      execFile("/bin/sh", ["-c", line], { env }, (_error, stdout, stderr) =>
        done(`${stdout}${stderr}`),
      );
    });

  it("reaches no app however the shell names its channel and finds its door, and is put back after", async () => {
    const root = scratchDir("eval-task-shell-");
    const data = join(root, "data");
    const home = join(root, "home");
    app = await runningAppStandIn(root, [
      data,
      join(home, "Library", "Application Support", "infinitary"),
    ]);
    const named = (value: string, newName: string, oldName: string) => ({
      none: {},
      new: { [newName]: value },
      old: { [oldName]: value },
      both: { [newName]: value, [oldName]: value },
    });
    const addresses = named(app.channel.address, "INFINITARY_AXI_ADDRESS", "FM3000_AXI_ADDRESS");
    const keys = named(app.channel.keyFile, "INFINITARY_AXI_KEY", "FM3000_AXI_KEY");
    const doors = {
      data: { INFINITARY_DATA: data },
      inbox: { INFINITARY_INBOX: join(data, "integrations", "inbox") },
      both: { INFINITARY_DATA: data, INFINITARY_INBOX: join(data, "integrations", "inbox") },
      home: {},
    };
    let cases = 0;
    for (const [addressWay, address] of Object.entries(addresses))
      for (const [keyWay, keyed] of Object.entries(keys))
        for (const [doorWay, found] of Object.entries(doors)) {
          const started: NodeJS.ProcessEnv = {
            PATH: `${AXI_BIN}${delimiter}/usr/bin${delimiter}/bin`,
            HOME: home,
            INFINITARY_AXI_VERSION: "running-app",
            ...address,
            ...keyed,
            ...found,
          };
          const env = { ...started };
          const back = leaveTaskShell(join(root, "out"), env);
          const printed = await run(
            "infinitary-task-axi progress --text 'Reading'; infinitary-axi tasks",
            env,
          );
          back();
          const way = `address ${addressWay}, key ${keyWay}, door ${doorWay}`;
          expect([way, app.reached]).toEqual([way, []]);
          expect([way, printed]).toEqual([
            way,
            expect.stringMatching(
              /this shell has no channel to an Infinitary task[\s\S]*Infinitary is not open/,
            ),
          ]);
          expect([way, env]).toEqual([way, started]);
          cases++;
        }
    expect(cases).toBe(64);
  });
});
