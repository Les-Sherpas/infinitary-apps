import type { Slot } from "@shared/modelSlots";
import { PERSISTENT_BUDGET_MS } from "@shared/reasoning";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { crewmateTimeBudgetNote } from "../pi/piResources";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import type { CrewCore } from "./crewCore";
import type { TaskRuntime } from "./crewRuntime";
import { asksPersistent, persistentAskFor, persistentNote } from "./persistentAsk";
import { timeBudgetNoteFor } from "./promptContext";

/**
 * Whether a crew task asks for OpenAI's Persistent level, and its 24-hour
 * time budget (INF-16713's approved plan, part persistent-level, items 2 and
 * 5: "override_reasoning and update_task reasoning take it when the captain
 * names it ... Quick steps a Settings choice down to Max, never a named
 * one"; the captain's pick on INF-16722's live check: a 24-hour budget).
 */

const ASTRA = { provider: "openai-codex", id: "gpt-6.3-astra" };

function setup(
  options: { settingsPersistent?: boolean; rigor?: "quick" | "reviewed"; offered?: boolean } = {},
) {
  let now = 1_000;
  const tasks = new TaskService({ db: freshDatabase(), now: () => now, strict: true });
  seedTask(tasks, { id: "build", title: "Build the export", status: "running" });
  const core = {
    options: {
      tasks,
      router: {
        servedChoice: () => ({ model: ASTRA, slot: "high" as Slot }),
        persistentChoice: (_ref: unknown, slot: Slot) =>
          options.settingsPersistent === true && slot === "high",
      },
    },
    briefs: { deriveRigor: () => options.rigor ?? "reviewed" },
    facts: { machineOf: () => "local" },
    now: () => now,
  } as unknown as CrewCore;
  (core.options as { persistentOffered?: () => boolean }).persistentOffered = () =>
    options.offered ?? true;
  return { tasks, core, tick: (ms: number) => (now += ms) };
}

describe("a task's Persistent ask", () => {
  it("follows a Settings Persistent choice, which Quick steps down to Max", () => {
    expect(asksPersistent(setup({ settingsPersistent: true }).core, "build", ASTRA)).toBe(true);
    expect(
      asksPersistent(setup({ settingsPersistent: true, rigor: "quick" }).core, "build", ASTRA),
    ).toBe(false);
    expect(asksPersistent(setup().core, "build", ASTRA)).toBe(false);
  });

  it("keeps a named Persistent under Quick, and a named other effort outranks a Settings Persistent", () => {
    const quick = setup({ rigor: "quick" });
    quick.tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    expect(asksPersistent(quick.core, "build", ASTRA)).toBe(true);
    const named = setup({ settingsPersistent: true });
    named.tasks.updateFields("build", { reasoning: "max" }, "firstmate");
    expect(asksPersistent(named.core, "build", ASTRA)).toBe(false);
  });

  it("runs 24 hours from its first ask, a deadline later asks keep", () => {
    const { core, tasks, tick } = setup();
    tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    expect(persistentAskFor(core, "build", ASTRA)).toEqual({ until: 1_000 + 24 * 60 * 60 * 1000 });
    tick(60_000);
    expect(persistentAskFor(core, "build", ASTRA)).toEqual({ until: 1_000 + PERSISTENT_BUDGET_MS });
  });

  it("records what a request went at, with the reason for Max", () => {
    expect(
      persistentNote(
        { ...ASTRA, name: "GPT-6.3 Astra" },
        { sent: "max", reason: "OpenAI refused Persistent before any output" },
      ),
    ).toBe(
      "GPT-6.3 Astra: Persistent requested. Using Max on the same model and account because OpenAI refused Persistent before any output.",
    );
  });
});

describe("a Persistent turn's time budget", () => {
  it("names the deadline and the time now, and says how to use and wait out the time", () => {
    const note = crewmateTimeBudgetNote("Thu, Dec 24, 9:00 AM PST", "Wed, Dec 23, 9:00 AM PST");
    expect(note).toContain("You have until Thu, Dec 24, 9:00 AM PST for this task.");
    expect(note).toContain("It is Wed, Dec 23, 9:00 AM PST now.");
    expect(note).toContain("Read the time with `date`");
    expect(note).toContain("keep improving and verifying your result");
    expect(note).toContain("end your turn: the app wakes you when it arrives");
    expect(note).toContain("Stay within this task's scope");
    expect(note).toContain("Send your report before the deadline.");
  });
});

describe("the time budget on a crew turn", () => {
  const runtime = (sent?: "persistent" | "max") =>
    ({
      accountId: "acct_chatgpt",
      ...(sent ? { persistentSent: sent } : {}),
      session: { modelRef: () => ASTRA, reasoning: () => ({ level: "max", persistent: true }) },
    }) as unknown as TaskRuntime;

  it("rides every Persistent turn until the deadline, and none after it", () => {
    const { core, tasks, tick } = setup();
    tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    const first = timeBudgetNoteFor(core, "build", runtime());
    expect(first).toMatch(/^Time budget \(Persistent reasoning\):/);
    tick(60_000);
    const second = timeBudgetNoteFor(core, "build", runtime("persistent"));
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    tick(PERSISTENT_BUDGET_MS);
    expect(timeBudgetNoteFor(core, "build", runtime("persistent"))).toBeUndefined();
  });

  it("rides no turn of a task that runs Max", () => {
    const named = setup();
    named.tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    expect(timeBudgetNoteFor(named.core, "build", runtime("max"))).toBeUndefined();
    const unoffered = setup({ offered: false });
    unoffered.tasks.updateFields("build", { reasoning: "persistent" }, "firstmate");
    expect(timeBudgetNoteFor(unoffered.core, "build", runtime())).toBeUndefined();
    expect(timeBudgetNoteFor(setup().core, "build", runtime())).toBeUndefined();
  });
});
