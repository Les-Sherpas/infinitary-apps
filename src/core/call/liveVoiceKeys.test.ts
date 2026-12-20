import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { geminiLiveModels } from "./liveVoiceKeys";

/**
 * Settings' Live voice list offers only the Gemini models that can hold a
 * call (docs/live-voice.md, "Settings"): reproducing outside issue #2138
 * showed gemini-3.5-transcribe-live and gemini-3.8-live-extended-thinking
 * in the list, though Google refused the app's call setup on both.
 *
 * The fixture is Google's live model list as a Gemini key read it, beside
 * what each model did with the app's own test call on Google's own address:
 * the setup, card note and typed words `LiveVoiceModels.testCall` sends, over
 * the one-session token path a call takes. A model held the call when it
 * both spoke and called work.
 */
type Reading = { setupComplete: boolean; spoke: boolean; calledWork: boolean };

const fixture = JSON.parse(
  readFileSync(join(__dirname, "fixtures", "geminiLiveList.json"), "utf8"),
) as { list: unknown; testCalls: Record<string, Reading> };

it("lists exactly the Gemini live models whose test call spoke and called work", () => {
  const held = Object.entries(fixture.testCalls)
    .filter(([, reading]) => reading.spoke && reading.calledWork)
    .map(([model]) => model);
  expect(held).toHaveLength(6);
  expect(geminiLiveModels(fixture.list).map((row) => row.model)).toEqual(held);
});
