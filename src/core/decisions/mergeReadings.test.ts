import type { DecisionAnswer, DecisionState } from "@shared/decisions";
import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { type MergeDirection, type RadarReading, READING_QUESTION_VERSION } from "./mergeQuestion";
import { MergeReadings, READING_VOTES, wordsSha } from "./mergeReadings";

// The captain chose "Read each direction once, when its words are added or
// change, and keep the reading" (INF-14691).

const lowMerges: MergeDirection = {
  id: "d-meter-low",
  text: "In meter, a change rated low on every risk dimension merges on its own once all checks pass.",
  revision: 1,
  origin: "captain-turn",
  heard: { from: "turn" },
  scope: "everywhere",
};

function models(answers: Array<RadarReading | "failed">) {
  const asked: string[] = [];
  let next = 0;
  return {
    asked,
    models: {
      allowsUse: () => true,
      switchMark: () => 0,
      decide: async (
        _caller: unknown,
        state: DecisionState,
      ): Promise<Record<string, DecisionAnswer>> => {
        asked.push(String(state.facts.direction));
        const answer = answers[next++ % answers.length] ?? "failed";
        return {
          reading:
            answer === "failed"
              ? { value: "unsure", outcome: "failed", version: READING_QUESTION_VERSION }
              : { value: answer, outcome: "answered", version: READING_QUESTION_VERSION },
        };
      },
    },
  };
}

function readings(answers: Array<RadarReading | "failed">) {
  const ledger = new DecisionStore(openInMemoryDatabase());
  const { models: m, asked } = models(answers);
  return { owner: new MergeReadings(m, ledger, () => 1000), asked, ledger };
}

const signal = new AbortController().signal;

describe("MergeReadings", () => {
  it("keeps a direction's reading and reads the same words without asking again", async () => {
    const { owner, asked, ledger } = readings(["merge-all-low"]);

    expect(await owner.read([lowMerges], signal)).toEqual({ "d-meter-low": "merge-all-low" });
    expect(await owner.read([lowMerges], signal)).toEqual({ "d-meter-low": "merge-all-low" });

    expect(asked).toHaveLength(READING_VOTES);
    expect(
      ledger.mergeReading("d-meter-low", wordsSha(lowMerges), READING_QUESTION_VERSION),
    ).toMatchObject({ reading: "merge-all-low" });
  });

  it("asks again once the direction's words change", async () => {
    const { owner, asked } = readings(["merge-all-low"]);
    await owner.read([lowMerges], signal);

    const reworded = {
      ...lowMerges,
      text: "In meter, ask me before merging any change rated high on any risk dimension.",
      revision: 2,
    };
    await owner.read([reworded], signal);

    expect(asked).toHaveLength(2 * READING_VOTES);
    expect(asked.at(-1)).toContain("rated high on any risk dimension");
  });

  it("keeps the reading most votes gave", async () => {
    const { owner } = readings(["merge-all-low", "unsure", "merge-all-low"]);

    expect(await owner.read([lowMerges], signal)).toEqual({ "d-meter-low": "merge-all-low" });
  });

  it("keeps unsure when no reading has a majority", async () => {
    const { owner } = readings(["merge-all-low", "merge-no-high", "none"]);

    expect(await owner.read([lowMerges], signal)).toEqual({ "d-meter-low": "unsure" });
  });

  it("keeps nothing when a vote failed and the others differ, so the next read asks again", async () => {
    const { owner, asked } = readings(["merge-all-low", "failed", "merge-no-high"]);

    expect(await owner.read([lowMerges], signal)).toEqual({});
    expect(owner.kept([lowMerges])).toEqual({});
    await owner.read([lowMerges], signal);
    expect(asked).toHaveLength(2 * READING_VOTES);
  });

  it("keeps nothing when too few votes answered, so the next read asks again", async () => {
    const { owner, asked } = readings(["merge-all-low", "failed", "failed"]);

    expect(await owner.read([lowMerges], signal)).toEqual({});
    expect(owner.kept([lowMerges])).toEqual({});
    await owner.read([lowMerges], signal);
    expect(asked).toHaveLength(2 * READING_VOTES);
  });

  it("shares one ask between a read ahead and a merge offer reading the same words", async () => {
    const { owner, asked } = readings(["merge-all-low"]);

    const [ahead, offer] = await Promise.all([
      owner.read([lowMerges], signal),
      owner.read([lowMerges], signal, "export-format"),
    ]);

    expect(ahead).toEqual(offer);
    expect(asked).toHaveLength(READING_VOTES);
  });
});
