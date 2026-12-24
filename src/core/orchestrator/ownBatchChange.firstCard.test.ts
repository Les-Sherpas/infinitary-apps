import { afterEach, describe, expect, it, vi } from "vitest";
import { firedTimers } from "../../../tests/helpers/firedTimers";
import { BRANCH, HEAD, home, REPO, STORY, TASK } from "../../../tests/helpers/ownBatchChangeHome";
import { currentRequest, RequestLimit } from "../session/requestLimit";
import { MERGE_CARD_WORDS } from "./mergeCardSteps";

// Intent: INF-17296's goal, "A crewmate confirming the story of a change that has nothing in its
// project's batch record gets its merge card without waiting for a batch pass to end". On Dec 24
// a crewmate's first merge card was refused after 2 minutes, three calls in a row, behind one
// pass, though the batch held nothing of its task. A change the batch does hold still waits its
// turn: `ownBatchChange.dropped.test.ts` owns that.

const PARSER_HEAD = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

/** Lets every turn and read already able to go on reach its next wait. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => vi.restoreAllMocks());

describe("a crewmate's first merge card while a batch pass runs", () => {
  it("is ready with its story confirmed before the pass ends, and the pass saves nothing of its change", async () => {
    // Fired by no one: a write that takes a turn here waits behind the pass for good.
    const at = home({ turns: { request: currentRequest, schedule: firedTimers().schedule } });
    // The working copy has the pushed version checked out; changePublication's tests own
    // reading it with git.
    vi.spyOn(at.service.publication, "presentationHead").mockResolvedValue(HEAD);
    const limit = firedTimers();
    const requests = new RequestLimit({
      now: limit.now,
      onLimit: () => undefined,
      schedule: limit.schedule,
    });
    at.other("parser01", "fix(parser): read dates with a time zone", PARSER_HEAD);
    await at.pass();
    expect(at.open()?.members.map((member) => member.taskId)).toEqual(["parser01"]);
    at.prepare();

    // The host takes its time to answer the pass's read of the batch's pull request.
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const pull = at.forge.pull.bind(at.forge);
    at.forge.pull = async (number: number) => {
      await answered;
      return pull(number);
    };
    let ended = false;
    const passing = at.pass().then(() => {
      ended = true;
    });
    await settle();

    const walked = await Promise.race([
      requests.run(TASK, "show_merge_card", "inf:work:show-merge-card", () =>
        at.service.mergeCard.walk(TASK),
      ),
      new Promise((resolve) => setTimeout(() => resolve("still waiting for the pass"), 2_000)),
    ]);
    expect(walked).toEqual({
      did: [MERGE_CARD_WORDS.batchConfirmed(BRANCH)],
      ready: { revision: 1, title: STORY.title, head: HEAD },
    });
    expect(ended).toBe(false);

    answer();
    await passing;
    expect(at.tasks.delivery.changePresentation(TASK, BRANCH)?.completion).toMatchObject({
      revision: 1,
      head: HEAD,
    });
    expect(JSON.stringify(at.batches.record(REPO))).not.toContain(TASK);
  });
});
