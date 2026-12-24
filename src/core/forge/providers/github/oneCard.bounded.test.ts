/**
 * Bounded check of rule R2 of INF-8232's plan for one consent model, part 3:
 * "a write github_write holds gets the same answer through github_write and
 * through the integrations call". A shipping task's write on its own project
 * is not held, so github_write sends it at once while the integrations call
 * sends nothing without a yes, and no integration write gains a path that
 * sends without a click (docs/forge.md, "One tool rule and one approval
 * card"). A yes the crewmate names in words is github_write's own (R5,
 * cover.bounded.test.ts).
 *
 * Every crewmate kind that writes (a shipping task, a task with no project,
 * an answer task, a side-effect task) times both targets (its own project,
 * another repository) times each typed yes the captain may hold (none, the
 * Settings rule, Allow for this task, Always allow here) drives the real
 * gateway and integrations service over the GitHub stand-in, and compares
 * what reached GitHub and which approval cards went up. Part 6 adds the
 * crew's mode (the captain's pick: "the mode works inside the one check;
 * one card per write"), so R2 holds in every mode: Full access, Ask first,
 * and Automatic review with a reviewer that allows or blocks.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup } from "../../../../../tests/helpers/githubGatewayHarness";
import { oneCard } from "../../../../../tests/helpers/oneCardGateway";

afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

const REASON = "Tell the reporter the meter fix is in.";
const CALLERS = ["task-1", "task-2", "task-3", "task-side-effect"] as const;
const TARGETS = {
  own: { method: "POST", path: "/repos/octo/meter/issues/1/comments", body: '{"body":"Fixed."}' },
  other: { method: "POST", path: "/repos/acme/site/issues", body: '{"title":"meter"}' },
} as const;
const HELD = ["none", "rule", "task", "place"] as const;
/** The crew's mode, and under Automatic review the reviewer's answer. */
const MODES = [
  { mode: "full" },
  { mode: "ask" },
  { mode: "auto", verdict: "allow" },
  { mode: "auto", verdict: "block-data" },
] as const;

type Outcome = "sent" | "asked" | "refused";

describe("R2: one answer through github_write and the integrations call", () => {
  it("gives every kept write the same answer through both tools, under each typed yes and crew's mode", async () => {
    let cases = 0;
    for (const caller of CALLERS)
      for (const [target, input] of Object.entries(TARGETS))
        for (const held of HELD)
          for (const crew of MODES) {
            const label = JSON.stringify({ caller, target, held, crew });
            const world = await oneCard();
            const { integrations, presented, seen, asksOf, writeAs } = world;
            const call = () =>
              integrations.forTask(caller).call("GitHub", "write", input, undefined, REASON);
            if (held === "rule") {
              const row = integrations.view().integrations[0];
              integrations.setRule(row?.id ?? "", "write", true, row?.runsRevision);
            } else if (held !== "none") {
              // Under Full access a shipping task's own write raises no ask to click.
              if (caller === "task-1" && target === "own") world.setMode("auto");
              await call();
              const ask = asksOf(caller).at(-1);
              expect(ask?.always, label).toBe("place");
              const choice = held === "task" ? "task" : "always";
              expect(
                await integrations.sendAsk(caller, ask?.id ?? "", choice),
                label,
              ).toMatchObject({
                ok: true,
              });
            }
            // The captain's yeses were kept under Full access; the mode applies to the writes after.
            world.setMode(crew.mode);
            if ("verdict" in crew) world.setVerdict(crew.verdict);
            const reviewed: number[] = [];
            const outcome = async (run: () => Promise<{ text: string }>): Promise<Outcome> => {
              const sent = seen.length;
              const cards = presented.length;
              const reviews = world.reviews.length;
              const answer = await run();
              reviewed.push(world.reviews.length - reviews);
              if (presented.length > cards) return "asked";
              if (seen.length > sent && !answer.text.startsWith("Refused")) return "sent";
              return "refused";
            };
            const viaTool = await outcome(() => writeAs(caller).run({ ...input, reason: REASON }));
            const viaCall = await outcome(call);
            cases++;
            // Worked out from the plan: a kept write goes on any typed yes that covers it, else asks;
            // under Ask first or a reviewer's block it asks whatever yes is held.
            const modeKeeps =
              crew.mode === "ask" || ("verdict" in crew && crew.verdict !== "allow");
            const expected: Outcome = held === "none" || modeKeeps ? "asked" : "sent";
            if (caller === "task-1" && target === "own") {
              // The shipping task's own write is not kept: github_write sends it at once, and the
              // call that would have asked under Full access names that call instead of a card.
              const answered = held === "none" && crew.mode === "full" ? "refused" : expected;
              expect([viaTool, viaCall], label).toEqual(["sent", answered]);
              continue;
            }
            expect([viaTool, viaCall], label).toEqual([expected, expected]);
            // Under Automatic review the reviewer reads each tool's write once; in other modes never.
            expect(reviewed, label).toEqual(crew.mode === "auto" ? [1, 1] : [0, 0]);
            if (expected === "asked") {
              // Under Ask first both cards offer Only this time alone.
              const once = presented.slice(-2).map((ask) => ask.once === true);
              expect(once, label).toEqual(crew.mode === "ask" ? [true, true] : [false, false]);
            }
          }
    expect(cases).toBe(4 * 2 * 4 * 4);
  });
});

/**
 * Bounded check of the captain's ask that a run a standing direction allows
 * raises no approval card, whichever command its crewmate reaches for
 * (docs/integrations.md, "The rules"): the integrations call answers a
 * shipping task's own-project write that github_write sends at once with
 * that call, a path no host could take with why, sends nothing itself, and
 * asks for every other write.
 *
 * Every kind of write below, from every crewmate kind that writes, under
 * every crew's mode, with no yes held, on the real gateway and service over
 * the GitHub stand-in. Each call the answer names is then made, so a named
 * call that would ask or be refused fails here.
 */
describe("an own-project write github_write sends at once raises no card through the integrations call", () => {
  const OWN = "/repos/octo/meter";
  const START = '{"ref":"main","return_run_details":true}';
  const WRITES = {
    "a check's start": ["POST", `${OWN}/actions/workflows/verify.yml/dispatches`, START],
    "a check's start by the documents' path": [
      "POST",
      "/repos/{owner}/{repo}/actions/workflows/verify.yml/dispatches",
      START,
    ],
    "a run's failed jobs again": ["POST", `${OWN}/actions/runs/9/rerun-failed-jobs`],
    "a comment": ["POST", `${OWN}/issues/1/comments`, '{"body":"Fixed."}'],
    "a removal": ["DELETE", `${OWN}/issues/comments/5`],
    "a release": ["POST", `${OWN}/releases`, '{"tag_name":"v1.4.0"}'],
    "a release's words": ["PATCH", `${OWN}/releases/9`, '{"body":"Meter 1.4."}'],
    "a merge": ["PUT", `${OWN}/pulls/3/merge`, '{"merge_method":"squash"}'],
    "a move of the default branch": ["PATCH", `${OWN}/git/refs/heads/main`, '{"sha":"abc"}'],
    "a pull request beside its story": ["POST", `${OWN}/pulls`, '{"title":"Fix the meter"}'],
    "a body that is no JSON": ["POST", `${OWN}/issues/1/comments`, "Fixed."],
    "a path half filled in": ["POST", "/repos/octo/{repo}/issues/1/comments", '{"body":"Hi."}'],
    "another repository": ["POST", "/repos/acme/site/issues", '{"title":"meter"}'],
    "the account": ["POST", "/user/repos", '{"name":"lamp"}'],
  } as const;
  /** The writes above that github_write sends at once and are no removal or release. */
  const NAMED = [
    "a check's start",
    "a check's start by the documents' path",
    "a run's failed jobs again",
    "a comment",
  ];
  /** The write above whose path no host could take, so no card asks about it either. */
  const REFUSED = "a path half filled in";
  /** Tasks whose own-project writes go at once: one that ships a change, and an operation. */
  const SHIPS = ["task-1", "task-operation"];

  it("names a call github_write sends at once, refuses a path no host takes, or asks, and never sends", async () => {
    let cases = 0;
    let made = 0;
    for (const caller of [...SHIPS, "task-2", "task-3", "task-side-effect"])
      for (const crew of MODES) {
        const { integrations, presented, seen, writeAs, setMode, setVerdict } = await oneCard();
        setMode(crew.mode);
        if ("verdict" in crew) setVerdict(crew.verdict);
        const writes = () => seen.filter((request) => request.method !== "GET");
        for (const [kind, [method, path, body]] of Object.entries(WRITES)) {
          const label = JSON.stringify({ caller, crew, kind });
          const input = { method, path, ...(body === undefined ? {} : { body }) };
          const cards = presented.length;
          const sent = writes().length;
          const answer = await integrations
            .forTask(caller)
            .call("GitHub", "write", input, undefined, REASON);
          cases++;
          expect(answer.refused, label).toBe("refused");
          expect(writes(), label).toHaveLength(sent);
          const instead = SHIPS.includes(caller) && crew.mode === "full";
          const named = instead && NAMED.includes(kind);
          const refused = instead && kind === REFUSED;
          expect(presented.length - cards, label).toBe(named || refused ? 0 : 1);
          if (refused) expect(answer.text, label).toContain("Write the project's real name");
          if (!named) continue;
          const call = /Call github_write with method (\S+), path (\S+) and the same body\./.exec(
            answer.text,
          );
          const toldPath = path.replace("{owner}/{repo}", "octo/meter");
          expect(call?.slice(1), label).toEqual([method, toldPath]);
          await writeAs(caller).run({ ...input, method, path: call?.[2] ?? "" });
          made++;
          expect(presented, label).toHaveLength(cards);
          expect(writes().slice(sent), label).toEqual([
            expect.objectContaining({ method, path: toldPath, body: body ?? "" }),
          ]);
        }
      }
    expect(cases).toBe(5 * 4 * 14);
    expect(made).toBe(2 * 4);
  });
});
