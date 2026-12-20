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

  it("lists nothing when the acknowledged work started, or nothing was promised", () => {
    const score = scoreReplay([
      heard(request, "Let me look.Got it.", "Two cards are waiting on you."),
      unstarted("The Windows runner is back online.", "Got it, thanks for telling me.", false),
      unstarted("Can you hear me?", "Yes, I can hear you clearly.", false),
    ]);
    expect(score.faults.promised).toEqual([]);
  });
});
