/**
 * The intake shadow's step that fetches the day's ledger and the list's cursor, run for real
 * (docs/outside-intake.md, "On GitHub, in shadow"): the workflow's own shell, against GitHub's own
 * list of 2026-12-24 and its own artifact files. The intent is INF-17291: a run that read a ledger
 * GitHub listed above a newer one counted its batches from the older.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadYamlFile } from "./helpers/releaseWorkflows";

const { jobs } = loadYamlFile(".github/workflows/intake-shadow.yml") as {
  jobs: Record<string, { steps: { run?: string }[] }>;
};
const REPOSITORY = "infinitary-labs/infinitary-apps";

// GitHub's answers at 08:28 UTC, in its order: each list's newest is not its first.
const LISTED = {
  "intake-shadow-ledger": [
    { id: 17750446348, created_at: "2026-12-24T08:10:08Z", expired: false },
    { id: 17750298306, created_at: "2026-12-24T08:13:44Z", expired: false },
    { id: 17749266430, created_at: "2026-12-24T07:55:28Z", expired: false },
    { id: 17748869322, created_at: "2026-12-24T08:04:21Z", expired: false },
  ],
  "intake-shadow-cursor": [
    { id: 17748971689, created_at: "2026-12-24T07:52:20Z", expired: false },
    { id: 17748559947, created_at: "2026-12-24T07:55:40Z", expired: false },
    { id: 17748008614, created_at: "2026-12-24T07:53:24Z", expired: false },
  ],
};
// The files GitHub gave for the two newest, byte for byte.
const FILES: Record<number, string> = {
  17750298306:
    "UEsDBBQACAAIALVBmF0AAAAAAAAAAAAAAAALAAAAbGVkZ2VyLmpzb26rVkpJrFSyUjIyMDLTNTTSNTJR0lFKSixJzkgtVrIyNajlAgBQSwcI8yq2wSQAAAAiAAAAUEsBAi0DFAAIAAgAtUGYXfMqtsEkAAAAIgAAAAsAAAAAAAAAAAAgAKSBAAAAAGxlZGdlci5qc29uUEsFBgAAAAABAAEAOQAAAF0AAAAAAA==",
  17748559947:
    "UEsDBBQACAAIAPM+mF0AAAAAAAAAAAAAAAALAAAAY3Vyc29yLmpzb26rVkpJrFSyUjIyMDLTNTTSNTJW0lEqzsxLTlWyyivNydFRKkpNTFGyqq6t5QIAUEsHCO0xdXQuAAAALAAAAFBLAQItAxQACAAIAPM+mF3tMXV0LgAAACwAAAALAAAAAAAAAAAAIACkgQAAAABjdXJzb3IuanNvblBLBQYAAAAAAQABADkAAABnAAAAAAA=",
};

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** Runs the step's own shell, with GitHub answering `listed` and handing out only `FILES`. */
function fetchStep(listed: Record<string, object[]>) {
  const temp = mkdtempSync(join(tmpdir(), "intake-newest-"));
  dirs.push(temp);
  const github = join(temp, "github.mjs");
  writeFileSync(
    github,
    `const listed = ${JSON.stringify(listed)};
globalThis.fetch = async (url) =>
  Response.json({ artifacts: listed[new URL(url).searchParams.get("name")] });\n`,
  );
  for (const [id, zip] of Object.entries(FILES))
    writeFileSync(join(temp, id), Buffer.from(zip, "base64"));
  writeFileSync(
    join(temp, "gh"),
    `#!/bin/sh\nid="\${2#repos/${REPOSITORY}/actions/artifacts/}"\nexec cat "${temp}/\${id%/zip}"\n`,
    { mode: 0o755 },
  );
  const step = jobs.list!.steps.find((s) => s.run?.includes("intake-shadow-$kind"));
  // A pipe from Node is a socket, on which bash reads the person's rc file and drops this PATH.
  const ran = spawnSync("bash", ["--norc", "-e", "-c", step!.run!], {
    encoding: "utf8",
    env: {
      PATH: [temp, dirname(process.execPath), process.env.PATH].join(delimiter),
      NODE_OPTIONS: `--import=${pathToFileURL(github)}`,
      GITHUB_REPOSITORY: REPOSITORY,
      RUNNER_TEMP: temp,
    },
  });
  const kept = (file: string) =>
    existsSync(join(temp, file)) ? JSON.parse(readFileSync(join(temp, file), "utf8")) : null;
  return { ran, ledger: kept("ledger-in/ledger.json"), cursor: kept("cursor-in/cursor.json") };
}

describe("the list step's ledger and cursor", { timeout: 20_000 }, () => {
  it("are the newest GitHub made, wherever its list puts them", () => {
    const { ran, ledger, cursor } = fetchStep(LISTED);
    expect(ran.stderr).toContain("intake-shadow-ledger: 17750298306");
    expect(ran.stderr).toContain("intake-shadow-cursor: 17748559947");
    expect(ran.status).toBe(0);
    expect(ledger).toEqual({ day: "2026-12-24", batches: 50 });
    expect(cursor).toEqual({ day: "2026-12-23", since: null, read: {} });
  });

  it("are left out before any run kept one, and stop the list when GitHub does not hand one over", () => {
    const none = fetchStep({ "intake-shadow-ledger": [], "intake-shadow-cursor": [] });
    expect(none.ran.status).toBe(0);
    expect([none.ledger, none.cursor]).toEqual([null, null]);
    const gone = { id: 17750914296, created_at: "2026-12-24T08:28:25Z", expired: false };
    const refused = fetchStep({ ...LISTED, "intake-shadow-ledger": [gone] });
    expect(refused.ran.status).not.toBe(0);
  });
});
