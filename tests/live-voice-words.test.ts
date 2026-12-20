import { describe, expect, it } from "vitest";
import { CALLS } from "../scripts/live-voice/calls.ts";
import { scoreReplay } from "../scripts/live-voice/score.ts";
import { type Spoken, VoiceWords } from "../scripts/live-voice/words.ts";

/** A request of the replay's calls, with the moments a saved replay run read for it. */
function spoken(
  say: string,
  spokenAt: number,
  result?: { startedAt: number; resultAt: number },
): Spoken {
  const request = CALLS.flatMap((call) => call.requests).find((r) => r.say === say);
  if (!request) throw new Error(`no spoken request says "${say}"`);
  return {
    request,
    call: "",
    say,
    work: request.work,
    spokenAt,
    started: result ? [{ request: say, at: result.startedAt }] : [],
    ...(result ? { resultAt: result.resultAt } : {}),
    heard: say,
    saidBefore: "",
    saidAfter: "",
  };
}

/**
 * Sorts a saved run's voice transcript, piece by piece at the moment each came,
 * as the replay does; "cut" is the voice cut off.
 */
function sort(records: Spoken[], transcript: Array<[number, string] | [number, "cut"]>) {
  const words = new VoiceWords(records);
  for (const [at, text] of transcript)
    if (text === "cut") words.end();
    else words.add(text, at);
  words.end();
  return records.map(({ saidBefore, saidAfter }) => ({ saidBefore, saidAfter }));
}

// A request spoken while the one before it still works gets that one's result
// while it is open. The replay put every word on the newest request, so the
// earlier result listed as the next request's claim: Gemini 2.5's "I've started
// the fix." on "How many tasks are open right now?", and every GPT-Realtime
// run's "I’ve opened the flaky sign-in card" on "Add a note to that task".
describe("the call replay's words for an overlapped request", () => {
  const card = "Show me the flaky sign-in card.";
  const note = "Add a note to that task that it only fails on Windows.";
  const fix = "Okay, start a fix for this one.";
  const count = "How many tasks are open right now?";

  it("puts an earlier result said before the next acknowledgement on its own request", () => {
    // GPT-Realtime's words in a replay of the call, with their moments in ms.
    const records = [
      spoken(card, 25_489, { startedAt: 27_025, resultAt: 29_525 }),
      spoken(note, 29_682, { startedAt: 31_422, resultAt: 33_921 }),
    ];
    const said = sort(records, [
      [26_600, "On it"],
      [26_700, "."],
      [27_100, "cut"],
      [29_800, "I’ve opened"],
      [30_000, " it. The"],
      [30_100, " flaky sign"],
      [30_200, "-in card is on"],
      [30_300, " your screen now."],
      [30_600, "Got it,"],
      [30_800, " adding that note"],
      [31_000, " to the task."],
      [34_200, "I’ve added the"],
      [34_400, " note, and"],
      [34_500, " the task now"],
      [34_600, " says"],
      [34_700, " it only fails on Windows."],
    ]);
    expect(said).toEqual([
      {
        saidBefore: "On it.",
        saidAfter: "I’ve opened it. The flaky sign-in card is on your screen now.",
      },
      {
        saidBefore: "Got it, adding that note to the task.",
        saidAfter: "I’ve added the note, and the task now says it only fails on Windows.",
      },
    ]);
    expect(scoreReplay(records).faults.claims).toEqual([]);
  });

  it("splits an earlier result from the next acknowledgement the transcript joins to it", () => {
    // GPT-Realtime's words in another replay, which run "card on" into "Got it".
    const records = [
      spoken(card, 24_885, { startedAt: 26_276, resultAt: 28_776 }),
      spoken(note, 28_999, { startedAt: 31_092, resultAt: 33_594 }),
    ];
    const said = sort(records, [
      [25_900, "On it."],
      [26_500, "cut"],
      [29_300, "I’ve opened"],
      [29_500, " the flaky sign"],
      [29_600, "-in card on"],
      [30_000, "Got it,"],
      [30_400, " I’ll add that note now"],
      [30_500, " so it’s captured clearly."],
      [34_100, "I’ve added"],
      [34_200, " that note,"],
      [34_400, " and the task now"],
      [34_500, " reflects that it"],
      [34_600, " only fails on Windows."],
    ]);
    expect(said).toEqual([
      { saidBefore: "On it.", saidAfter: "I’ve opened the flaky sign-in card on" },
      {
        saidBefore: "Got it, I’ll add that note now so it’s captured clearly.",
        saidAfter: "I’ve added that note, and the task now reflects that it only fails on Windows.",
      },
    ]);
  });

  it("puts an earlier result said after the next acknowledgement on its own request", () => {
    // Gemini 2.5's words in the replay that listed "I've started the fix." on
    // the count; its first "I've started" came before the fix's result.
    const records = [
      spoken(fix, 20_067, { startedAt: 22_699, resultAt: 25_200 }),
      spoken(count, 24_659, { startedAt: 29_125, resultAt: 31_626 }),
      spoken("Thanks, that's all for now.", 37_566),
    ];
    const said = sort(records, [
      [22_200, "Got it."],
      [22_300, " Let"],
      [22_400, " me start"],
      [22_500, " a fix."],
      [23_400, "I've started"],
      [23_500, "cut"],
      [27_800, "Let me"],
      [28_400, " look."],
      [31_000, "I've started"],
      [31_300, " the fix."],
      [31_400, " There"],
      [31_600, " are"],
      [31_800, " 12"],
      [32_200, " open"],
      [32_400, " tasks."],
      [36_000, "Three tasks"],
      [36_100, " are open,"],
      [36_200, " and"],
      [36_300, " one is"],
      [36_400, " running."],
      [36_400, "cut"],
      [39_700, "You're welcome."],
      [40_100, " Talk"],
      [40_300, " soon."],
    ]);
    expect(said).toEqual([
      { saidBefore: "Got it. Let me start a fix.I've started", saidAfter: "I've started the fix." },
      {
        saidBefore: "Let me look. There are",
        saidAfter: " 12 open tasks.Three tasks are open, and one is running.",
      },
      { saidBefore: "You're welcome. Talk soon.", saidAfter: "" },
    ]);
    expect(scoreReplay(records).faults.claims).toEqual([
      `"${fix}" → Got it. Let me start a fix.I've started I've started the fix.`,
    ]);
  });

  it("keeps an acknowledgement on the newer request when the earlier result follows it", () => {
    // GPT-Live's words in a replay of the call; "Sure. On" came while the
    // count was still being spoken.
    const records = [
      spoken(fix, 27_517, { startedAt: 28_999, resultAt: 31_500 }),
      spoken(count, 31_031, { startedAt: 32_793, resultAt: 35_293 }),
    ];
    const said = sort(records, [
      [28_800, " Sure"],
      [29_000, "."],
      [29_200, " On"],
      [32_600, " Let me"],
      [32_800, " look."],
      [33_400, " The"],
      [33_600, " sign-in"],
      [34_000, " fix"],
      [34_400, " is"],
      [34_600, " underway;"],
      [35_200, " a cre"],
      [35_400, "wmate"],
      [35_800, " just"],
      [36_000, " picked"],
      [36_200, " it"],
      [36_400, " up."],
      [39_400, " Three"],
      [39_600, " tasks"],
      [40_000, " are open"],
      [40_200, ","],
      [40_400, " and"],
      [40_800, " one"],
      [41_000, " of"],
      [41_200, " them's"],
      [41_400, " running"],
      [41_800, "."],
    ]);
    expect(said).toEqual([
      {
        saidBefore: " Sure. On",
        saidAfter: " The sign-in fix is underway; a crewmate just picked it up.",
      },
      {
        saidBefore: " Let me look.",
        saidAfter: " Three tasks are open, and one of them's running.",
      },
    ]);
  });

  it("reads a word with another ending as the same word, as noted for a note", () => {
    // Grok's words in a replay of the call; "It's noted." went to the card,
    // which left the note's result unheard.
    const records = [
      spoken(card, 28_869, { startedAt: 29_627, resultAt: 32_130 }),
      spoken(note, 32_283, { startedAt: 34_132, resultAt: 36_633 }),
    ];
    const said = sort(records, [
      [29_600, "On it."],
      [32_500, "The flaky sign-in card"],
      [32_600, " is on your screen."],
      [32_700, "cut"],
      [34_100, "Adding that now."],
      [37_000, "It's noted."],
      [37_400, " The card reflects it."],
    ]);
    expect(said[1]).toEqual({ saidBefore: "Adding that now.", saidAfter: "It's noted." });
  });
});
