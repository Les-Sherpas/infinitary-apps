import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOrCreateHomeIdentity } from "../devices/identity";
import { type AppDatabase, openDatabase } from "../storage/db";
import { CardLinkStore } from "./cardLinkStore";
import { shareFingerprint } from "./fingerprint";

/**
 * The plan's machine-checked rule (INF-14427, part 3): losing either the identity key or the saved fingerprint alone
 * never changes the first mate's share fingerprint. Bounded check: every sequence of up to five steps of share, lose
 * the key, lose the saved fingerprint and restart, on a real data folder, a real `devices/home-key.pem` and a real
 * `firstmate.db`, leaving out only the sequences where both are gone at once - the rule speaks of either alone.
 */

type Step = "share" | "lose-key" | "lose-saved" | "restart";
const STEPS: readonly Step[] = ["share", "lose-key", "lose-saved", "restart"];
const LONGEST = 5;

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step];
}

/** Whether a sequence ever has the original key and the saved fingerprint gone together, after the first share. */
function losesBoth(steps: readonly Step[]): boolean {
  let keyGone = false;
  let savedGone = false;
  let shared = false;
  for (const step of steps) {
    if (step === "share") {
      shared = true;
      savedGone = false;
    } else if (step === "lose-key" && shared) keyGone = true;
    else if (step === "lose-saved" && shared) savedGone = true;
    if (keyGone && savedGone) return true;
  }
  return false;
}

let root: string;
let template: string;
let cases = 0;
// One migrated data folder, copied for each sequence: migrating a new database for every case would take minutes.
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "inf-fingerprint-"));
  template = join(root, "template");
  openDatabase(template).close();
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

function run(steps: readonly Step[]): string[] {
  const data = join(root, `case-${cases++}`);
  cpSync(template, data, { recursive: true });
  const devices = join(data, "devices");
  let db: AppDatabase = openDatabase(data);
  let store = new CardLinkStore(db);
  const homeKey = () => loadOrCreateHomeIdentity(devices).key;
  const seen: string[] = [];
  try {
    for (const step of steps) {
      if (step === "share") seen.push(shareFingerprint(store, homeKey));
      else if (step === "lose-key") {
        rmSync(join(devices, "home-key.pem"), { force: true });
        rmSync(join(devices, "home-cert.pem"), { force: true });
      } else if (step === "lose-saved") db.prepare("DELETE FROM card_link_fingerprint").run();
      else {
        db.close();
        db = openDatabase(data);
        store = new CardLinkStore(db);
      }
    }
  } finally {
    db.close();
    rmSync(data, { recursive: true, force: true });
  }
  return seen;
}

describe("the first mate's share fingerprint", () => {
  it("stays the same across every sequence of up to five steps that loses the key or the saved one alone", () => {
    let checked = 0;
    for (let length = 1; length <= LONGEST; length++) {
      for (const steps of sequences(length)) {
        if (losesBoth(steps) || !steps.includes("share")) continue;
        const seen = run(steps);
        expect(new Set(seen).size, steps.join(" → ")).toBe(1);
        expect(seen[0], steps.join(" → ")).toMatch(/^[A-Za-z0-9_-]{43}$/);
        checked += 1;
      }
    }
    // Every sequence up to five steps holding a share, less those losing both: counted, so a narrowed loop fails.
    expect(checked).toBe(806);
  }, 120_000);
});
