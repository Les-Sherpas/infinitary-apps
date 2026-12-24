/**
 * The line a minute's check readings take (INF-17159: answers that landed
 * together had 48 readings record in one stretch of about a second, and
 * spread over turns with nothing held they set off a board push every few
 * readings). The real `ReadingTurns`, with the test playing the event loop's
 * turns.
 *
 * Its rule, checked over every case up to a bound: each reading goes on
 * exactly once, in the order the answers came, one in a turn, with the
 * board's updates held until its writes are in; once the line is empty the
 * hold is let go.
 */
import { expect, it } from "vitest";
import { ReadingTurns } from "./readingTurns";

/** Answers that land in one turn; with `again`, each reading then waits for one answer more. */
type Landing = { answers: number; again: boolean };

/**
 * Plays rounds of the event loop: in each, one turn brings its answers, then
 * each turn the line asked for before that runs, as Node runs a round's
 * immediates.
 */
async function play(landings: readonly Landing[]) {
  const later: (() => void)[] = [];
  let holds = 0;
  let turn = 0;
  let asked = 0;
  const turns = new ReadingTurns(
    () => {
      holds += 1;
      return () => {
        holds -= 1;
      };
    },
    (run) => later.push(run),
  );
  const wentOn: { id: number; turn: number; holds: number }[] = [];
  const answer = async (again: boolean) => {
    const id = asked++;
    await turns.next();
    if (again) void answer(false);
    // The watch's own write follows the reading's, a wait or two later in the same turn.
    await Promise.resolve();
    wentOn.push({ id, turn, holds });
  };
  const inTurn = async (run: () => void) => {
    turn += 1;
    run();
    await new Promise<void>((resolve) => process.nextTick(resolve));
  };
  // A line that never empties ends the play at the bound, and `stillAsking` says so.
  for (let round = 0; round < landings.length + 50; round += 1) {
    const landing = landings[round];
    if (!landing && later.length === 0) break;
    if (landing?.answers)
      await inTurn(() => {
        for (let i = 0; i < landing.answers; i += 1) void answer(landing.again);
      });
    for (const run of later.splice(0)) await inTurn(run);
  }
  return { asked, wentOn, holds, stillAsking: later.length };
}

// Bound: four rounds, each bringing 0 to 4 answers whose readings wait once
// more or not; 9^4 = 6,561 cases, gaps that empty the line among them.
it("hands on every reading once, in order, one in a turn, and holds the board's updates until the last has written", async () => {
  const perRound: Landing[] = [{ answers: 0, again: false }];
  for (let answers = 1; answers <= 4; answers += 1)
    for (const again of [false, true]) perRound.push({ answers, again });
  let cases = 0;
  for (const first of perRound)
    for (const second of perRound)
      for (const third of perRound)
        for (const fourth of perRound) {
          const landings = [first, second, third, fourth];
          const total = landings.reduce(
            (sum, { answers, again }) => sum + answers * (again ? 2 : 1),
            0,
          );
          const { asked, wentOn, holds, stillAsking } = await play(landings);
          const seen = {
            asked,
            order: wentOn.map(({ id }) => id),
            turns: new Set(wentOn.map(({ turn }) => turn)).size,
            unheld: wentOn.filter((reading) => reading.holds !== 1).length,
            holds,
            stillAsking,
          };
          if (
            seen.asked !== total ||
            seen.order.length !== total ||
            seen.order.some((id, at) => id !== at) ||
            seen.turns !== total ||
            seen.unheld ||
            seen.holds ||
            seen.stillAsking
          )
            expect({ landings, ...seen }).toEqual({
              landings,
              asked: total,
              order: Array.from({ length: total }, (_, at) => at),
              turns: total,
              unheld: 0,
              holds: 0,
              stillAsking: 0,
            });
          cases += 1;
        }
  expect(cases).toBe(9 ** 4);
});
