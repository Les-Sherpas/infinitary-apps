import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { integrationKeys } from "../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  type ForgeRenewal,
  type ForgeSignInProvider,
  type ForgeSignInRecord,
  ForgeSignInStore,
  ForgeSignIns,
} from "./signIns";
import { type ForgeSignInValues, secretsSignInValues } from "./signInValues";

/**
 * Formal verification, bounded check. The rule, from docs/forge.md ("Where
 * a sign-in is kept"): a move of an earlier version's file into Secrets that
 * cannot finish keeps the file and tries again, never leaving two copies -
 * once a later move finishes, Secrets holds exactly one entry for the
 * sign-in, the file names it and holds no token, and the sign-in still
 * works. Every case: a renewing and a key sign-in, each interrupted at every
 * step the move takes (each Secrets call before or after it lands, each
 * write of the file before it lands), then moved again by the next start.
 */

const HOST = "github.com";
const START = Date.parse("2026-12-01T09:00:00.000Z");

/** The steps of one move, through the rewrite of its file. */
const MOVE_STEPS = 6;

type Step = { kind: string; at: "before" | "after" };

class Interrupted extends Error {}

function github(renewing: boolean) {
  const live = new Set(["gho_from_file"]);
  let liveRefresh = "ghr_1";
  let renewals = 0;
  const provider: ForgeSignInProvider = {
    host: HOST,
    name: "GitHub",
    start: async () => {
      throw new Error("no device flow here");
    },
    wait: async () => ({ outcome: "denied" }),
    whoAmI: async (token) =>
      live.has(token)
        ? { state: "ok", login: "octo", status: 200 }
        : { state: "rejected", status: 401 },
    ...(renewing
      ? {
          renew: async (refreshToken: string): Promise<ForgeRenewal> => {
            if (refreshToken !== liveRefresh)
              return { outcome: "refused", reason: "bad_refresh_token" };
            renewals += 1;
            live.clear();
            live.add(`gho_renewed_${renewals}`);
            liveRefresh = `ghr_${renewals + 1}`;
            return {
              outcome: "renewed",
              token: `gho_renewed_${renewals}`,
              scopes: ["repo"],
              refreshToken: liveRefresh,
              expiresInS: 8 * 3600,
            };
          },
        }
      : {}),
  };
  return { provider, live: (token: string) => live.has(token) };
}

/** The store, with every write of a sign-in's file counted as a step that may be cut off. */
class CutStore extends ForgeSignInStore {
  step: (kind: string) => void = () => {};
  override write(host: string, record: ForgeSignInRecord): void {
    this.step("write");
    super.write(host, record);
  }
}

/** The values, with each call a step cut off before it starts or after it lands. */
function cutValues(
  values: ForgeSignInValues,
  step: (kind: string, at: Step["at"]) => void,
): ForgeSignInValues {
  return {
    kind: values.kind,
    ...(values.reserve
      ? {
          reserve: async (label: string) => {
            step("reserve", "before");
            const ref = await values.reserve?.(label);
            step("reserve", "after");
            return ref;
          },
        }
      : {}),
    keep: async (value, label, into) => {
      step("keep", "before");
      const kept = await values.keep(value, label, into);
      step("keep", "after");
      return kept;
    },
    use: (input) => values.use(input),
    forget: (kept) => values.forget(kept),
  };
}

function everyFile(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? everyFile(path) : [path];
  });
}

/** One case: a file moved with the `cut`-th step interrupted, then moved again by a new start. */
async function moveCutAt(renewing: boolean, cut: number | undefined) {
  const host = github(renewing);
  const root = join(scratchDir("infinitary-forges-move-"), "forges");
  mkdirSync(join(root, HOST), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(root, HOST, "sign-in.json"),
    `${JSON.stringify({
      token: "gho_from_file",
      ...(renewing ? { refreshToken: "ghr_1", expiresAt: START + 8 * 3600_000 } : {}),
      scopes: ["repo"],
      login: "octo",
      createdAt: START - 1000,
    })}\n`,
    { mode: 0o600 },
  );
  const secrets = integrationKeys();
  const steps: Step[] = [];
  const store = new CutStore(root);
  const take = (kind: string, at: Step["at"]) => {
    steps.push({ kind, at });
    if (steps.length === cut) throw new Interrupted(`cut at ${kind} ${at}`);
  };
  store.step = (kind) => take(kind, "before");
  const first = new ForgeSignIns({
    store,
    providers: [host.provider],
    projectsOn: () => 1,
    push: () => {},
    now: () => START,
  });
  first.keepValuesIn(cutValues(secretsSignInValues(secrets.keys), take));
  await first.move();
  store.step = () => {};

  // The next start: Secrets opened again, nothing cut off.
  const next = new ForgeSignIns({
    store: new ForgeSignInStore(root),
    providers: [host.provider],
    projectsOn: () => 1,
    push: () => {},
    now: () => START,
  });
  next.keepValuesIn(secretsSignInValues(secrets.restart()));
  await next.move();
  const file = JSON.parse(readFileSync(join(root, HOST, "sign-in.json"), "utf8"));
  const entries = (await secrets.entries()).filter((entry) => !entry.discoverable);
  const disk = everyFile(root)
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  return { steps, file, entries, disk, token: await next.token(HOST), host };
}

describe("a move that cannot finish keeps the file and tries again, never leaving two copies", () => {
  for (const renewing of [false, true]) {
    it(`holds at every interruption of a ${renewing ? "renewing sign-in" : "key"}'s move`, async () => {
      const whole = await moveCutAt(renewing, undefined);
      // The move's own steps: the reference asked, written, the value kept,
      // the file rewritten without its tokens. A renewing sign-in's renewal
      // after them is a renewal like any other.
      expect(whole.steps.slice(0, MOVE_STEPS).map((step) => `${step.kind} ${step.at}`)).toEqual([
        "reserve before",
        "reserve after",
        "write before",
        "keep before",
        "keep after",
        "write before",
      ]);
      for (let cut = 1; cut <= MOVE_STEPS; cut += 1) {
        const at = await moveCutAt(renewing, cut);
        const where = `cut at step ${cut} (${at.steps[cut - 1]?.kind} ${at.steps[cut - 1]?.at})`;
        expect(
          at.entries.map((entry) => entry.ref),
          where,
        ).toEqual([at.file.secret]);
        expect(at.file, where).not.toHaveProperty("token");
        expect(at.file, where).not.toHaveProperty("refreshToken");
        expect(at.disk, where).not.toMatch(/gho_|ghr_/);
        expect(at.token && at.host.live(at.token), where).toBe(true);
        if (renewing) expect(at.host.live("gho_from_file"), where).toBe(false);
      }
    });
  }
});
