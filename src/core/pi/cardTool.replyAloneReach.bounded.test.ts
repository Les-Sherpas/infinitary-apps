import { describe, expect, it, vi } from "vitest";
import { bashQuote } from "../../../tests/helpers/generatedCalls";
import { seatCommandTool } from "../axi/seatCommands";
import { validateToolArgs } from "../session/toolArgs";
import type { BoundTool } from "../session/tools";
import { createEmitCardTool, type ReplyAlone } from "./cardTool";
import { piToolOf } from "./toolSpec";

/**
 * The rule, from INF-16935 (filed from INF-16754's report): a first mate emit_card with no body
 * that names reads, sql or files is refused in words naming them and writes nothing, instead of
 * writing only the thread line and dropping them with no word. One that names none still writes
 * its line as before.
 *
 * A bounded check: each of reads, sql and files left out, given as an empty list or naming
 * entries (27 combinations), on every reply alone shape - answers_message or not, and no mark,
 * signs_off or settles - sent through each door a first mate calls emit_card by: the shared
 * argument check Claude, Antigravity and commands run, Pi's own, and a command line. A command
 * line cannot give an empty list, so there an empty list is left out.
 */

type Reach = "absent" | "empty" | "named";
type Mark = "none" | "signs_off" | "settles";
type Case = { reads: Reach; sql: Reach; files: Reach; answersMessage: boolean; mark: Mark };

const REPLY = "Both proofs are on the card above; the crew's run log is there to save.";
const CARD_ID = "card-fm-crew-proof";
const ASKED = 5897;
const SETTLED = "Keep the live proof card";
const READS = ["tasks.board", "feed.recent"];
const SQL = ["v_tasks_v1"];
const FILES = [
  "/Users/someone/Library/Application Support/infinitary/crewmates/r7/evidence/run.log",
];

function cases(): Case[] {
  const reach = ["absent", "empty", "named"] as const;
  const out: Case[] = [];
  for (const reads of reach)
    for (const sql of reach)
      for (const files of reach)
        for (const answersMessage of [true, false])
          for (const mark of ["none", "signs_off", "settles"] as const)
            out.push({ reads, sql, files, answersMessage, mark });
  return out;
}

function listOf(reach: Reach, items: string[]): string[] | undefined {
  if (reach === "absent") return undefined;
  return reach === "empty" ? [] : items;
}

function argsOf(c: Case): Record<string, unknown> {
  const reads = listOf(c.reads, READS);
  const sql = listOf(c.sql, SQL);
  const files = listOf(c.files, FILES);
  return {
    id: CARD_ID,
    reply: REPLY,
    ...(reads ? { reads } : {}),
    ...(sql ? { sql } : {}),
    ...(files ? { files } : {}),
    ...(c.answersMessage ? { answers_message: ASKED } : {}),
    ...(c.mark === "signs_off" ? { signs_off: true } : {}),
    ...(c.mark === "settles" ? { settles: SETTLED } : {}),
  };
}

function lineOf(c: Case): string {
  const repeated = (flag: string, reach: Reach, items: string[]) =>
    reach === "named" ? items.flatMap((item) => [flag, bashQuote(item)]) : [];
  return [
    "infinitary-card-axi emit",
    "--id",
    CARD_ID,
    "--reply",
    bashQuote(REPLY),
    ...repeated("--reads", c.reads, READS),
    ...repeated("--sql", c.sql, SQL),
    ...repeated("--files", c.files, FILES),
    ...(c.answersMessage ? ["--answers-message", String(ASKED)] : []),
    ...(c.mark === "signs_off" ? ["--signs-off"] : []),
    ...(c.mark === "settles" ? ["--settles", bashQuote(SETTLED)] : []),
  ].join(" ");
}

/** The fields a case names, in the order the refusal names them. */
function namedOf(c: Case): string[] {
  return [
    ...(c.reads === "named" ? ["reads"] : []),
    ...(c.sql === "named" ? ["sql"] : []),
    ...(c.files === "named" ? ["files"] : []),
  ];
}

/** The first mate's real emit_card over a host that records what it was asked to show or write. */
function firstmateEmitCard() {
  const onCard = vi.fn(() => CARD_ID);
  const onReplyAlone = vi.fn((_reply: ReplyAlone) => "Wrote your line.");
  const tool = createEmitCardTool(onCard, undefined, {
    role: "firstmate",
    onReplyAlone,
  }) as unknown as BoundTool;
  return { tool, onCard, onReplyAlone };
}

type Door = (c: Case, tool: BoundTool) => Promise<string>;

type PiTool = {
  prepareArguments: (args: unknown) => Record<string, unknown>;
  execute: (
    id: string,
    params: Record<string, unknown>,
  ) => Promise<{ content: { text: string }[] }>;
};

const DOORS: Record<string, Door> = {
  "typed tools": async (c, tool) => {
    const checked = validateToolArgs(tool, argsOf(c));
    if (!checked.ok) throw new Error(checked.message);
    return (await tool.run(checked.data)).text ?? "";
  },
  "Pi's typed tools": async (c, tool) => {
    const pi = piToolOf(tool) as unknown as PiTool;
    const output = await pi.execute("call", pi.prepareArguments(argsOf(c)));
    return output.content.map((part) => part.text).join("");
  },
  commands: async (c, tool) =>
    (await seatCommandTool([tool]).run({ command: lineOf(c) })).text ?? "",
};

async function outcome(door: Door, c: Case) {
  const { tool, onCard, onReplyAlone } = firstmateEmitCard();
  let answer = "";
  let refused = "";
  try {
    answer = await door(c, tool);
  } catch (error) {
    refused = error instanceof Error ? error.message : String(error);
  }
  return { answer, refused, shown: onCard.mock.calls, written: onReplyAlone.mock.calls };
}

describe("the first mate's emit_card without a body", () => {
  for (const [name, door] of Object.entries(DOORS)) {
    it(`refuses reads, sql or files in words and writes its line when it names none, through ${name}`, async () => {
      const all = cases();
      expect(all).toHaveLength(162);
      for (const c of all) {
        const label = `${name}: ${lineOf(c)} (${JSON.stringify(argsOf(c))})`;
        const { answer, refused, shown, written } = await outcome(door, c);
        const named = namedOf(c);
        expect(shown, label).toEqual([]);
        if (named.length) {
          expect(`${refused}${answer}`, label).toContain(
            `Card refused: a write without body only adds reply to the card's thread, so it would drop the ${named.join(", ")} it names. To change them on your own card, send it again with title and body; leave them out to write reply alone. Nothing was written.`,
          );
          expect(written, label).toEqual([]);
        } else {
          expect(refused, label).toBe("");
          expect(written, label).toEqual([
            [
              {
                cardId: CARD_ID,
                text: REPLY,
                ...(c.answersMessage ? { answersMessage: ASKED } : {}),
                ...(c.mark === "signs_off" ? { signsOff: true } : {}),
                ...(c.mark === "settles" ? { settles: SETTLED } : {}),
              },
            ],
          ]);
          expect(answer, label).toContain("Wrote your line.");
        }
      }
    });
  }
});
