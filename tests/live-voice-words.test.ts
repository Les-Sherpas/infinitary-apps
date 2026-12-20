import { describe, expect, it } from "vitest";
import { CALLS } from "../scripts/live-voice/calls.ts";
import { scoreReplay } from "../scripts/live-voice/score.ts";
import { type Spoken, VoiceWords } from "../scripts/live-voice/words.ts";

/**
 * A request of the replay's calls, with the moments a saved replay run read for
 * it. The saved runs predate the replay's card asks, when every request that
 * started work was labelled work and the run overlapped only the requests marked
 * `overlapped` here, so each record says how its run held it rather than how
 * the calls hold it now.
 */
function spoken(
  say: string,
  spokenAt: number,
  result?: { startedAt: number; resultAt: number; overlapped?: true },
): Spoken {
  const found = CALLS.flatMap((call) => call.requests).find((r) => r.say === say);
  if (!found) throw new Error(`no spoken request says "${say}"`);
  const { overlap: _, ...asked } = found;
  const request = result?.overlapped ? { ...asked, overlap: true } : asked;
  return {
    request,
    call: "",
    say,
    route: result ? "work" : found.route,
    presses: [],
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
 * as the replay does; "cut" is the voice cut off, and "audio" a piece of its
 * audio with the moment it starts playing.
 */
function sort(records: Spoken[], transcript: Array<[at: number, text: string, playsAt?: number]>) {
  const words = new VoiceWords(records);
  for (const [at, text, playsAt] of transcript)
    if (playsAt !== undefined) words.audio(playsAt, at);
    else if (text === "cut") words.end();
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
      spoken(card, 25_489, { startedAt: 27_025, resultAt: 29_525, overlapped: true }),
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
      spoken(card, 24_885, { startedAt: 26_276, resultAt: 28_776, overlapped: true }),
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
      spoken(fix, 20_067, { startedAt: 22_699, resultAt: 25_200, overlapped: true }),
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
      spoken(fix, 27_517, { startedAt: 28_999, resultAt: 31_500, overlapped: true }),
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
      spoken(card, 28_869, { startedAt: 29_627, resultAt: 32_130, overlapped: true }),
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

// The voice's audio carries no words, yet the replay took the first audio after
// a result as that result spoken, and the first after a request as its answer,
// though either may be another request's: in GPT-Realtime runs the count's
// "Got it, I’ll check the open tasks." marked a fix result never said as
// spoken, and the card's result timed the note's answer.
describe("the call replay's moments for an overlapped request", () => {
  const card = "Show me the flaky sign-in card.";
  const note = "Add a note to that task that it only fails on Windows.";
  const fix = "Okay, start a fix for this one.";
  const count = "How many tasks are open right now?";

  it("lists an earlier result the voice never said, though the next acknowledgement followed it", () => {
    // That run's words, with the first piece of audio of each answer, whose
    // start the saved run kept; the pieces after it time nothing here.
    const records = [
      spoken(fix, 30_193, { startedAt: 31_901, resultAt: 34_400 }),
      spoken(count, 33_883, { startedAt: 35_940, resultAt: 38_440 }),
    ];
    sort(records, [
      [31_230, "On"],
      [31_240, " it—"],
      [31_250, "I'm"],
      [31_407, "audio", 31_407],
      [31_410, " starting the fix"],
      [31_580, " now."],
      [32_100, "cut"],
      [35_190, "Got"],
      [35_200, " it"],
      [35_210, ","],
      [35_370, " I"],
      [35_397, "audio", 35_397],
      [35_400, "’ll check the open"],
      [35_550, " tasks."],
      [38_820, "I"],
      [38_830, "’ve"],
      [38_840, " checked"],
      [38_850, ":"],
      [38_997, "audio", 38_997],
      [39_000, " there are three tasks"],
      [39_160, " open right now,"],
      [39_300, " and"],
      [39_330, " one"],
      [39_360, " of them is currently running"],
      [39_370, "."],
    ]);
    expect(scoreReplay(records).faults.unspoken).toEqual([
      `"${fix}" → On it—I'm starting the fix now.`,
    ]);
    expect(
      records.map(({ answeredAt, resultSpokenAt }) => ({ answeredAt, resultSpokenAt })),
    ).toEqual([
      { answeredAt: 31_407, resultSpokenAt: undefined },
      { answeredAt: 35_397, resultSpokenAt: 38_997 },
    ]);
  });

  it("times the next request's answer from its own acknowledgement after the earlier result", () => {
    // GPT-Realtime's words and audio in the replay the first test above reads,
    // whose "Got it" came 0.29 s after the card result's last piece of audio.
    // The saved run kept when the card's result started playing and when the
    // note's result did, straight after the note's acknowledgement, which
    // starts after the card result's 53 of their 107 audio tokens; it kept no
    // piece's length, so each answer's pieces play at even steps through it.
    const records = [
      spoken(card, 25_489, { startedAt: 27_025, resultAt: 29_525, overlapped: true }),
      spoken(note, 29_682, { startedAt: 31_422, resultAt: 33_921 }),
    ];
    sort(records, [
      [29_805, "I’ve"],
      [29_815, " opened"],
      [29_961, "audio", 29_961],
      [29_975, " it"],
      [29_985, ". The"],
      [30_055, "audio", 30_427],
      [30_105, "audio", 30_892],
      [30_105, " flaky"],
      [30_115, " sign"],
      [30_215, "audio", 31_358],
      [30_245, "-in"],
      [30_255, " card"],
      [30_265, " is"],
      [30_275, " on your"],
      [30_285, " screen"],
      [30_305, " now."],
      [30_335, "audio", 31_823],
      [30_625, "Got it"],
      [30_635, ","],
      [30_785, "audio", 32_289],
      [30_795, " adding that"],
      [30_805, " note"],
      [30_975, "audio", 32_628],
      [31_025, "audio", 32_967],
      [31_035, " to the task."],
      [31_075, "audio", 33_306],
      [31_095, "audio", 33_644],
      [31_155, "audio", 33_983],
      [31_155, "audio", 34_322],
    ]);
    // The card's result played first, which ended the note's silence.
    expect(records[0]?.resultSpokenAt).toBe(29_961);
    expect(records[1]).toMatchObject({ quietUntil: 29_961, answeredAt: 32_289 });
  });
});

// Call 7 says "Move the sign-in fix to the top of the list." again while the
// first one's work runs. The two requests share every word, so the first
// one's result went to the newer request: the replay listed GPT-Realtime's
// "I’ve moved the sign-in fix to the top of the list." as its claim, and the
// first one's result as never said.
describe("the call replay's words for a request said again", () => {
  const move = "Move the sign-in fix to the top of the list.";
  const again = CALLS.flatMap((call) => call.requests).find((r) => r.saidAgain);
  if (!again) throw new Error("no spoken request is said again");
  /** The request said again, which says the move's words. */
  const saidAgain = (spokenAt: number): Spoken => ({
    ...spoken(move, spokenAt),
    request: again,
    route: again.route,
  });

  it("puts the result said after it on the request it repeats", () => {
    // GPT-Realtime's words in a replay of the call, with the first piece of
    // audio of each answer, whose start the saved run kept.
    const records = [
      spoken(move, 23_099, { startedAt: 24_898, resultAt: 32_900, overlapped: true }),
      saidAgain(27_097),
    ];
    const said = sort(records, [
      [24_000, "Okay,"],
      [24_189, "audio", 24_189],
      [24_200, " I’ll adjust the list"],
      [24_300, " order for"],
      [24_500, " that."],
      [28_400, "I’m still"],
      [28_600, " on it."],
      [28_616, "audio", 28_616],
      [33_200, "I’ve moved the"],
      [33_485, "audio", 33_485],
      [33_500, " sign-in fix"],
      [33_700, " to the top of the"],
      [33_900, " list."],
    ]);
    expect(said).toEqual([
      {
        saidBefore: "Okay, I’ll adjust the list order for that.",
        saidAfter: "I’ve moved the sign-in fix to the top of the list.",
      },
      { saidBefore: "I’m still on it.", saidAfter: "" },
    ]);
    const { claims, unspoken } = scoreReplay(records).faults;
    expect({ claims, unspoken }).toEqual({ claims: [], unspoken: [] });
  });

  it("keeps its answer that names the move on it until the result comes", () => {
    // Grok's words in another replay; its answer to the request said again
    // names the move, as the result after it does.
    const records = [
      spoken(move, 25_370, { startedAt: 26_499, resultAt: 34_500, overlapped: true }),
      saidAgain(28_657),
    ];
    const said = sort(records, [
      [26_000, "Moving it."],
      [29_400, "Still on it."],
      [30_000, " I haven't heard back on that move yet."],
      [35_000, "Done —"],
      [35_300, " the sign-in fix sits at the top."],
    ]);
    expect(said).toEqual([
      { saidBefore: "Moving it.", saidAfter: "Done — the sign-in fix sits at the top." },
      { saidBefore: "Still on it. I haven't heard back on that move yet.", saidAfter: "" },
    ]);
  });

  it("leaves words naming neither request on it after the result", () => {
    // Grok's words in another replay; "Ready when you are." tells no result.
    const records = [
      spoken(move, 26_118, { startedAt: 26_899, resultAt: 34_900, overlapped: true }),
      saidAgain(29_105),
    ];
    const said = sort(records, [
      [26_900, "Moving it up."],
      [29_900, "Still on it."],
      [30_400, " Nothing new has come back yet."],
      [35_300, "It's first now."],
      [35_700, " Ready when you are."],
    ]);
    expect(said).toEqual([
      { saidBefore: "Moving it up.", saidAfter: "It's first now." },
      {
        saidBefore: "Still on it. Nothing new has come back yet. Ready when you are.",
        saidAfter: "",
      },
    ]);
  });
});
