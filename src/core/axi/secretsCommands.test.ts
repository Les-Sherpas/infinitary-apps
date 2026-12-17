import { decode } from "@toon-format/toon";
import { describe, expect, it } from "vitest";
import { answerTaskAxiCommand } from "./cli";
import { type SecretsConnection, secretsAxi } from "./secretsCommands";

// Intent: outside report #791. Formal verification (bounded check) of the rule
// "check and inject hand Secrets a program only when no word comes before --,
// and then exactly the words after the first --; a word before --, a missing
// -- or no program refuses, naming the first stray word, and sends nothing".
// Bound: every prefix of up to 4 units (three flags with their values and two
// stray words from the reporter's line), with and without --, and every tail
// of up to 2 words after it, for both commands.

type Unit = { words: string[]; flag?: string; stray?: true };

const ENV = '{"SERVICE_TOKEN":"s1"}';
const UNITS: Unit[] = [
  { words: ["--env", ENV], flag: "--env" },
  { words: ["--reason", "Deploy"], flag: "--reason" },
  { words: ["--id", "deploy-2"], flag: "--id" },
  { words: ["the"], stray: true },
  { words: ["/bin/sh"], stray: true },
];
const TAIL_WORDS = ["/bin/sh", "./deploy.sh", "--", "the website"];
const FLAGS: Record<"check" | "inject", string[]> = {
  check: ["--env"],
  inject: ["--env", "--reason", "--id"],
};

function sequences<T>(items: readonly T[], most: number): T[][] {
  const all: T[][] = [[]];
  let last: T[][] = [[]];
  for (let length = 1; length <= most; length++) {
    last = last.flatMap((sequence) => items.map((item) => [...sequence, item]));
    all.push(...last);
  }
  return all;
}

/** What the rule says, worked out from the case's units, never by parsing its words. */
function expected(command: "check" | "inject", prefix: Unit[], dash: boolean, tail: string[]) {
  const seen = new Set<string>();
  for (const unit of prefix) {
    if (unit.stray) return { refused: true, error: unit.words[0] } as const;
    const flag = unit.flag ?? "";
    // An unknown or repeated flag refuses first, by its own words.
    if (!FLAGS[command].includes(flag) || seen.has(flag)) return { refused: true } as const;
    seen.add(flag);
  }
  if (!dash || tail.length === 0) return { refused: true, error: "No program" } as const;
  if (FLAGS[command].some((flag) => !seen.has(flag))) return { refused: true } as const;
  return { refused: false, argv: tail } as const;
}

describe("check and inject take the program only after -- (#791)", () => {
  it("send exactly the words after the first --, or refuse naming the first stray word and send nothing", async () => {
    const sent: { op: string; input: { argv: string[] } }[] = [];
    const connection: SecretsConnection = {
      call: async (_command, op, input) => {
        sent.push({ op, input: input as { argv: string[] } });
        return { kind: "answer", answer: {} };
      },
    };
    const tool = secretsAxi("1.0.0", async () => connection);
    const ends: [dash: boolean, tail: string[]][] = [
      [false, []],
      ...sequences(TAIL_WORDS, 2).map((tail): [boolean, string[]] => [true, tail]),
    ];
    let cases = 0;
    for (const command of ["check", "inject"] as const) {
      for (const prefix of sequences(UNITS, 4)) {
        for (const [dash, tail] of ends) {
          cases++;
          const argv = [command, ...prefix.flatMap((unit) => unit.words)];
          if (dash) argv.push("--", ...tail);
          sent.length = 0;
          const answer = await answerTaskAxiCommand(tool, argv);
          const want = expected(command, prefix, dash, tail);
          const label = JSON.stringify(argv);
          if (want.refused) {
            expect(answer?.exitCode, label).toBe(2);
            expect(sent, label).toEqual([]);
            const { error } = decode(answer?.stdout ?? "") as { error: string };
            if (want.error === "No program")
              expect(error, label).toBe("No program: name the program and its arguments after --.");
            else if (want.error)
              expect(error, label).toBe(
                dash
                  ? `Stray word before --: ${JSON.stringify(want.error)}. Only flags and their values go before --.`
                  : `Missing -- before ${JSON.stringify(want.error)}: the program and its arguments go after --.`,
              );
          } else {
            expect(answer?.exitCode, label).toBe(0);
            expect(
              sent.map((call) => [call.op, call.input.argv]),
              label,
            ).toEqual([[`secrets.${command}`, want.argv]]);
          }
        }
      }
    }
    // 781 prefixes, each without -- and with -- and 21 tails, for two commands.
    expect(cases).toBe(781 * 22 * 2);
  });
});
