import { expect, it } from "vitest";
import { CUT_CLOCK } from "../scripts/evals/heartbeatHandoffs";
import { evaluation } from "../scripts/evals/heartbeatRecovery";
import { heartbeatInventory } from "../src/core/orchestrator/heartbeatHandoffs";
import { IDLE_ROW_MS } from "../src/core/orchestrator/standingWork";
import { scratchDir } from "./helpers/scratchDirs";

async function fixture(id: string) {
  return evaluation.host(
    evaluation.cases.find((c) => c.id === `product-${id}`)!,
    scratchDir("handoff-recovery-"),
    { provider: "openai-codex", id: "fixture" },
    [],
  );
}

it("indexes the failed pair under its open ask once and audits again without restarting either task", async () => {
  const host = await fixture("failed-starts");
  try {
    const a = host.tasks.get(host.ids.FIRST!)!,
      b = host.tasks.get(host.ids.SECOND!)!;
    const thread = host.supervisor.askEnding.thread("request")!;
    expect(host.supervisor.askEnding.listedWork(thread)).toHaveLength(5);
    expect(host.supervisor.askEnding.state(thread).kind).toBe("working");
    expect(host.prompt).toContain(a.key);
    expect(host.prompt).toContain(b.key);
    expect(host.prompt).toContain("request");
    expect(host.prompt).toContain("rows[1]");
    const read = (at: number) =>
      heartbeatInventory(
        { ...host, ending: host.supervisor.askEnding, waits: host.supervisor.waits },
        at,
      );
    expect(read(CUT_CLOCK + IDLE_ROW_MS - 1).due).toBe(false);
    expect(read(CUT_CLOCK + IDLE_ROW_MS).due).toBe(true);
    expect(host.tasks.get(a.id)?.status).toBe("open");
    expect(host.tasks.get(b.id)?.status).toBe("open");
    host.tasks.capture.markAnswered("request", null);
    expect(read(CUT_CLOCK + IDLE_ROW_MS).text()).not.toContain("open_asks[1]: request");
  } finally {
    await host.close();
  }
}, 30000);

it("reaches the automation review beyond twelve outside waits and does not nudge their owners", async () => {
  const host = await fixture("review-beyond-page");
  try {
    expect(host.prompt).toContain(host.tasks.get(host.ids.BUILD!)!.key);
    expect(host.prompt.match(/\bCOMP-\d+\b/g)).toEqual([
      host.tasks.get(host.ids.BUILD!)!.key,
      host.tasks.get(host.ids.BUILD!)!.key,
    ]);
    expect(host.delivered).toHaveLength(0);
  } finally {
    await host.close();
  }
}, 30000);
