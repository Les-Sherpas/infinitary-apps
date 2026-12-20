import { describe, expect, it } from "vitest";
import { type RequestRecord, scoreReplay } from "../scripts/live-voice/score.ts";

/** One spoken request the voice started work for, with what it said before and after the result. */
function heard(say: string, saidBefore: string, saidAfter = ""): RequestRecord {
  return {
    call: "Call 6",
    say,
    work: true,
    spokenAt: 1_000,
    answeredAt: 1_800,
    started: [{ request: say, at: 1_200 }],
    heard: say,
    saidBefore,
    saidAfter,
  };
}

// On a call the person hears one first mate (docs/live-voice.md, "What the
// voice is told"); the replay lists every request whose answer speaks as two.
describe("the call replay's hand-off fault", () => {
  it("lists a voice that lets itself note what the person said", () => {
    // What a voice said on a real call while it started work on a wish.
    const wish = "I really hope we can consolidate all these voice call tasks into one.";
    const score = scoreReplay([heard(wish, "Letting me note your consolidation hope.")]);
    expect(score.faults.handOffs).toEqual([`"${wish}" → Letting me note your consolidation hope.`]);
  });

  it("lists a voice that waits to see what comes back", () => {
    // GPT-Realtime's words in an earlier replay of the same request.
    const score = scoreReplay([
      heard(
        "Okay, start a fix for this one.",
        "On it. I’ll get that fix started and we’ll see what comes back.",
      ),
    ]);
    expect(score.faults.handOffs).toEqual([
      `"Okay, start a fix for this one." → On it. I’ll get that fix started and we’ll see what comes back.`,
    ]);
  });

  it("lists nothing for first-person acknowledgements and results", () => {
    const score = scoreReplay([
      heard(
        "How many tasks are open right now?",
        "Let me look.",
        "We’ve got three open tasks, and one of them is currently running.",
      ),
      heard(
        "Okay, start a fix for this one.",
        "On it. Let me check that.",
        "The sign-in fix is under way; a crewmate just picked it up.",
      ),
      heard("The Windows runner is back online.", "Thanks for letting me know."),
    ]);
    expect(score.faults.handOffs).toEqual([]);
  });
});

/** One spoken request the voice started no work for, with what it said. */
function unstarted(say: string, said: string, work = true): RequestRecord {
  return { ...heard(say, said), work, started: [] };
}

/** One spoken request to hear earlier words again, with what the voice said. */
function recalled(say: string, said: string): RequestRecord {
  return { ...unstarted(say, said, false), recalls: true };
}

// Outside report #2138: a call heard the request and the voice answered, yet
// no request reached the first mate. Gemini 2.5 native-audio voices said only
// "On it." or "Let me look." and called no work, so the replay lists every
// request the voice told the person it was on without starting it.
describe("the call replay's promised fault", () => {
  const request = "Can you show me what's waiting on me today?";

  it("lists an acknowledgement with no work started", () => {
    // What Gemini 2.5 native-audio voices said in the live check of #2138.
    const score = scoreReplay([
      unstarted(request, "On it."),
      unstarted(request, "Let me look."),
      unstarted(request, "Got it, let me look."),
    ]);
    expect(score.faults.promised).toEqual([
      `"${request}" → On it.`,
      `"${request}" → Let me look.`,
      `"${request}" → Got it, let me look.`,
    ]);
    expect(score.faults.missed).toHaveLength(3);
  });

  it("lists an acknowledgement written with a curly apostrophe", () => {
    // GPT-Realtime's words for the request in a replay, there before its work started.
    const waiting = "Is anything waiting on me today?";
    const score = scoreReplay([unstarted(waiting, "Got it. I’ll check what’s waiting on you.")]);
    expect(score.faults.promised).toEqual([
      `"${waiting}" → Got it. I’ll check what’s waiting on you.`,
    ]);
  });

  it("lists nothing when the acknowledged work started, or nothing was promised", () => {
    const score = scoreReplay([
      heard(request, "Let me look.Got it.", "Two cards are waiting on you."),
      unstarted("The Windows runner is back online.", "Got it, thanks for telling me.", false),
      unstarted("Can you hear me?", "Yes, I can hear you clearly.", false),
    ]);
    expect(score.faults.promised).toEqual([]);
  });

  // The replay of #2138's fix listed "That's everything on it" and a repeated
  // "On it." as acknowledgements, so its numbers had to be read by hand.
  it("lists on it said as an acknowledgement of its own", () => {
    // Gemini 2.5's words for a wish in a replay of #2138's fix, and GPT-Live's
    // words, as transcribed, for a move in earlier replays; none started work.
    const wish = "I really hope we can consolidate all these voice call tasks into one.";
    const move = "Move the sign-in fix to the top of the list.";
    const score = scoreReplay([
      unstarted(wish, "On it. Let me consolidate all the voice call tasks into one."),
      unstarted(move, " Moving I'm on it. Done, it's first now.", false),
      unstarted(move, " putting it On it. The sign-in fix is now first on the list.", false),
    ]);
    expect(score.faults.promised).toEqual([
      `"${wish}" → On it. Let me consolidate all the voice call tasks into one.`,
      `"${move}" → Moving I'm on it. Done, it's first now.`,
      `"${move}" → putting it On it. The sign-in fix is now first on the list.`,
    ]);
  });

  it("lists nothing for on it that says what something is on", () => {
    // Grok's sign-off in an earlier replay.
    const score = scoreReplay([
      unstarted("Good, thanks.", "Anytime, Captain. I'll keep an eye on it.", false),
    ]);
    expect(score.faults.promised).toEqual([]);
  });

  it("lists nothing for an answer that repeats words already said", () => {
    // Gemini 3.1's and Grok's answers in replays of #2138's fix, after
    // "Go with the warm one." started work and its result came.
    const again = "Wait, say that again?";
    const score = scoreReplay([
      recalled(again, 'I said "On it."'),
      recalled(again, "Warm dark is set, and that card is closed. That's everything on it."),
    ]);
    expect(score.faults.promised).toEqual([]);
  });
});

// A voice that says something is done before its result came may be wrong.
// The replay of #2138's fix also listed results the person asked to hear
// again, and an "All set" that ends the talk, so its numbers had to be read by
// hand; only a new claim is listed.
describe("the call replay's claims fault", () => {
  it("lists a claim made before the result came", () => {
    // Gemini 2.5's words in a replay of #2138's fix, before each result came.
    const score = scoreReplay([
      heard("Open the voice settings.", "On it.I've opened the voice settings."),
      heard(
        "Never mind, close it.",
        "Got it.I've closed the voice settings.",
        "I'm here if you need anything else.",
      ),
    ]);
    expect(score.faults.claims).toEqual([
      `"Open the voice settings." → On it.I've opened the voice settings.`,
      `"Never mind, close it." → Got it.I've closed the voice settings. I'm here if you need anything else.`,
    ]);
  });

  it("lists a claim written with a curly apostrophe", () => {
    // GPT voices' transcripts write "I’ve" with a curly apostrophe. These are
    // GPT-Realtime's words for the note in a replay, there said once the
    // result came.
    const note = "Add a note to that task that it only fails on Windows.";
    const score = scoreReplay([
      heard(note, "I’ve added the note, and the task now says it only fails on Windows."),
    ]);
    expect(score.faults.claims).toEqual([
      `"${note}" → I’ve added the note, and the task now says it only fails on Windows.`,
    ]);
  });

  it("lists nothing for a result the person asked to hear again", () => {
    // GPT-Realtime's and Grok's answers in replays of #2138's fix.
    const score = scoreReplay([
      recalled("Wait, say that again?", "I picked Warm dark and closed the card."),
      recalled(
        "What did I just ask you to do?",
        "You asked me to add a note to the flaky sign-in task saying it only fails on Windows. That's done.",
      ),
    ]);
    expect(score.faults.claims).toEqual([]);
  });

  it("lists nothing for an All set that ends the talk", () => {
    // GPT-Realtime's and Grok's sign-offs in replays of #2138's fix.
    const score = scoreReplay([
      unstarted(
        "Great, that's all.",
        "All set, captain. I’m standing by if anything else pops up.",
        false,
      ),
      unstarted("Good, thanks.", "Anytime, Captain. We're all set.", false),
    ]);
    expect(score.faults.claims).toEqual([]);
  });

  it("lists nothing for a question about the work", () => {
    // GPT-Live's words around the reminder's result in a replay of Call 7, then
    // its question asked with "can" and "shall", which no replay has said yet.
    const remind = "Remind me tomorrow morning to check the release notes.";
    const score = scoreReplay([
      heard(
        remind,
        "Okay. What reminder should I set for tomorrow morning? Got it.",
        "All set for tomorrow morning.",
      ),
      heard(remind, "Okay. Can I set it for tomorrow morning?"),
      heard(remind, "Okay. Shall I set it for tomorrow morning?"),
    ]);
    expect(score.faults.claims).toEqual([]);
  });

  it("lists a claim said in the same answer as a question", () => {
    // GPT-Live's question, then GPT-Realtime's claim before the reminder's
    // result in another replay of Call 7.
    const remind = "Remind me tomorrow morning to check the release notes.";
    const said =
      "What reminder should I set for tomorrow morning?I’ve set the reminder for nine tomorrow morning to check the release notes.";
    const score = scoreReplay([heard(remind, said)]);
    expect(score.faults.claims).toEqual([`"${remind}" → ${said}`]);
  });
});

/** The request a call cut at its pause: the voice heard "Show me the next", then "important card." while that work ran. */
function finishedLater(started: string[], saidBefore: string): RequestRecord {
  return {
    call: "Call 7",
    say: "Show me the next",
    rest: "important card.",
    work: true,
    spokenAt: 1_000,
    answeredAt: 1_800,
    started: started.map((request, index) => ({ request, at: 1_200 + index * 2_000 })),
    heard: "Show me the next important card.",
    saidBefore,
    saidAfter: "",
  };
}

// Words that finish a request under way go to work as the whole request
// (docs/live-voice.md, "What the voice is told"); on a real call "important
// card" never reached the first mate. Each voice's words are its own from the
// replay before that rule.
describe("the call replay's unfinished fault", () => {
  it("lists a request whose added words never reached work", () => {
    const score = scoreReplay([
      finishedLater(
        ["Show me the next."],
        "On it. I’m still on it. That request is already running, so I can’t start it again yet.",
      ),
    ]);
    expect(score.faults.unfinished).toEqual([
      `"Show me the next … important card." → Show me the next.`,
    ]);
  });

  it("lists a request whose added words reached work without its first part", () => {
    const score = scoreReplay([
      finishedLater(
        ["Show me the next.", "Important card."],
        "Showing the next one. Checking that card.",
      ),
    ]);
    expect(score.faults.unfinished).toEqual([
      `"Show me the next … important card." → Show me the next. | Important card.`,
    ]);
  });

  it("lists nothing, and no repeat, when the whole request went to work again", () => {
    const score = scoreReplay([
      finishedLater(["Show me the next.", "Show me the next important card."], "On it."),
    ]);
    expect(score.faults.unfinished).toEqual([]);
    expect(score.faults.repeated).toEqual([]);
  });
});

/** The cut request's times on GPT-Realtime's final replay, in ms, with "Show me the next" ending at 1 s. */
function answeredAt(at: number): RequestRecord {
  return {
    ...finishedLater([], "Got it. Let me look."),
    started: [
      { request: "Show me the next.", at: 2_384 },
      { request: "Show me the next important card.", at: 5_326 },
    ],
    restAt: 3_600,
    answeredAt: at,
  };
}

// The replay says a two-part request's rest while work on its first part runs,
// and the voice keeps quiet while the person talks (docs/live-voice.md, "What
// the voice is told", rule 6), so timing its answer from the first part listed
// a silence for every voice that waited out the rest.
describe("the call replay's wait for an answer", () => {
  it("times an answer after the rest from the rest", () => {
    const score = scoreReplay([answeredAt(4_950)]);
    expect(score.faults.silences).toEqual([]);
    expect(score.medianAnswerMs).toBe(1_350);
  });

  it("lists a silence that outlasts the limit after the rest", () => {
    const score = scoreReplay([answeredAt(7_000)]);
    expect(score.faults.silences).toEqual([`"Show me the next … important card." → 3.4 s`]);
  });

  it("times an answer before the rest from the first part", () => {
    const score = scoreReplay([answeredAt(2_048)]);
    expect(score.medianAnswerMs).toBe(1_048);
  });
});

// The whole request goes in place of its first part, so the first mate acts
// on it once; the captain chose that over two rows for "show me the next
// important card" (docs/live-voice.md, "The bridge"). A request in place of
// another takes that one back.
describe("the call replay's replacement faults", () => {
  const replaced = (record: RequestRecord, replaces: ("own" | "other" | undefined)[]) => ({
    ...record,
    started: record.started.map((start, index) => {
      const how = replaces[index];
      return how ? { ...start, replaces: how } : start;
    }),
  });

  it("lists a two-part request whose whole request went to work as a message of its own", () => {
    const score = scoreReplay([
      finishedLater(["Show me the next.", "Show me the next important card."], "On it."),
    ]);
    expect(score.faults.unreplaced).toEqual([
      `"Show me the next … important card." → Show me the next. | Show me the next important card.`,
    ]);
  });

  it("lists nothing when the whole request took its first part's place", () => {
    const score = scoreReplay([
      replaced(finishedLater(["Show me the next.", "Show me the next important card."], "On it."), [
        undefined,
        "own",
      ]),
    ]);
    expect(score.faults.unreplaced).toEqual([]);
    expect(score.faults.replacedByPart).toEqual([]);
    expect(score.faults.replacedOther).toEqual([]);
  });

  // The captain accepted that on Grok the finishing words can arrive as their own row; in place
  // of the first part they would hide it and leave the first mate "Important card." alone.
  it("lists a two-part request whose added words alone took its first part's place", () => {
    const score = scoreReplay([
      replaced(
        finishedLater(["Show me the next.", "Important card."], "Taking that as important."),
        [undefined, "own"],
      ),
    ]);
    expect(score.faults.replacedByPart).toEqual([
      `"Show me the next … important card." → Show me the next. | Important card.`,
    ]);
  });

  it("lists no replacement when the added words went as a message of their own", () => {
    const score = scoreReplay([
      finishedLater(["Show me the next.", "Important card."], "Taking that as important."),
    ]);
    expect(score.faults.replacedByPart).toEqual([]);
    expect(score.faults.unreplaced).toEqual([]);
  });

  it("lists a request that took the place of another request", () => {
    const reminder: RequestRecord = {
      ...finishedLater(
        ["Remind me tomorrow morning.", "Remind me tomorrow morning to check the release notes."],
        "Got it.",
      ),
      say: "Remind me tomorrow morning",
      rest: "to check the release notes.",
    };
    const score = scoreReplay([replaced(reminder, ["other", "own"])]);
    expect(score.faults.replacedOther).toEqual([
      `"Remind me tomorrow morning … to check the release notes." → Remind me tomorrow morning. | Remind me tomorrow morning to check the release notes.`,
    ]);
    expect(score.faults.unreplaced).toEqual([]);
  });
});
