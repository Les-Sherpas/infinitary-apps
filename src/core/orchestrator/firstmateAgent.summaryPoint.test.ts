import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import type { SummaryPoint } from "@shared/summaryPoint";
import { describe, expect, it } from "vitest";
import { setupWithFlagship } from "../../../tests/helpers/firstmateFlagship";
import { fakeClockEachTest } from "../../../tests/helpers/firstmateHarness";
import { compactionNow } from "../session/compaction";
import type { SessionSpec } from "../session/session";

// Intent: INF-15538's approved plan, part fm-summary-point: under Automatic a
// first mate served commands summarizes after the same work as one served
// typed tools, its point lowered by the tool text it is no longer served, on
// Claude and on Pi alike; a number the person chose stays as set, a price step
// stays where it is, and a first mate served typed tools is unchanged.

fakeClockEachTest();

const BACKENDS = ["claude", "pi"] as const;

/** The seat the first mate on `backend` opens, served commands or typed tools, at the person's `point`. */
async function seat(
  backend: (typeof BACKENDS)[number],
  commands: boolean,
  point?: SummaryPoint,
): Promise<SessionSpec> {
  const provider = backend === "claude" ? CLAUDE_PROVIDER_ID : "openai-codex";
  const model = backend === "claude" ? "claude-opus" : "gpt-5.5";
  const { agent, settings, specs } = setupWithFlagship({
    accounts: [{ id: "acct", providerId: provider, label: "One", enabled: true }],
    availableModels: [{ provider, id: model }],
    claudeSeat: true,
    appToolCommands: () => commands,
  });
  settings.setFirstmateModel({ provider, id: model });
  if (point !== undefined) settings.setSummaryPoint(point);
  await agent.converse("hello");
  const spec = specs[0] as SessionSpec;
  expect(spec.binding.backend).toBe(backend);
  return spec;
}

/** The characters a seat is sent before any message: its prompt and each tool's name, description and schema. */
const startCharacters = (spec: SessionSpec) =>
  spec.instructions.base.length +
  spec.tools.reduce(
    (sum, tool) =>
      sum +
      JSON.stringify({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      }).length,
    0,
  );

describe("the first mate's Automatic summary point", () => {
  it.each(BACKENDS)(
    "on %s comes sooner on commands by the start the typed seat is sent more",
    async (backend) => {
      const typed = await seat(backend, false);
      const commands = await seat(backend, true);
      // Four characters a token, each tool and prompt counted on its own, so
      // rounding may move the point by under one token for each.
      const saved = (startCharacters(typed) - startCharacters(commands)) / 4;
      const rounding = typed.tools.length + commands.tools.length + 2;
      const rule = compactionNow(commands.compaction);
      expect(saved).toBeGreaterThan(5_000);
      expect(rule?.belowPriceStep).toBe(true);
      expect(Math.abs((rule?.maxContextTokens ?? 0) - (300_000 - saved))).toBeLessThanOrEqual(
        rounding,
      );
    },
  );

  it.each(BACKENDS)("on %s stays at 300,000 for a seat served typed tools", async (backend) => {
    expect(compactionNow((await seat(backend, false)).compaction)).toEqual({
      maxContextTokens: 300_000,
      belowPriceStep: true,
    });
  });

  it.each(BACKENDS)("on %s leaves a point the person chose as set", async (backend) => {
    expect(compactionNow((await seat(backend, true, 200_000)).compaction)).toEqual({
      maxContextTokens: 200_000,
    });
    expect(compactionNow((await seat(backend, true, "model")).compaction)).toEqual({});
  });
});
