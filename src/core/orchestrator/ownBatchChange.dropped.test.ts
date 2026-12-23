import type { ChangePresentation } from "@shared/changePresentation";
import { afterEach, describe, expect, it, vi } from "vitest";
import { firedTimers } from "../../../tests/helpers/firedTimers";
import { BRANCH, HEAD, home, STORY, TASK } from "../../../tests/helpers/ownBatchChangeHome";
import { CREW_WRITE_TURN_MS } from "../batches/turns";
import { BATCH_TURN_WORDS } from "../batches/words";
import { type ForgePull, presentationCommitMessage } from "../forge";
import { currentRequest, RequestLimit } from "../session/requestLimit";
import { MERGE_CARD_WORDS } from "./mergeCardSteps";

// Intent: the captain's ask after INF-17002, "once we understood it, we should figure out a
// durable fix so this doesn't happen again": a crewmate's write to a project's batches that has
// not started 2 minutes after it was asked leaves unrun and answers that nothing of it was
// recorded. A revised story's confirmation through show_merge_card is such a write; the review
// of INF-17007's first version found the walk then read the story as confirmed, while the batch
// kept the story's old words for its commit and nothing told the crewmate.

const MINUTE = 60_000;

/** Lets every turn and read already able to go on reach its next wait. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => vi.restoreAllMocks());

describe("a revised story's confirmation whose batch write waited 2 minutes behind a pass", () => {
  it("answers show_merge_card that nothing was recorded, keeps the batch's words, and confirms the story on the next call", async () => {
    const turnTimers = firedTimers();
    const limitTimers = firedTimers();
    const at = home({ turns: { request: currentRequest, schedule: turnTimers.schedule } });
    // The working copy has the pushed version checked out; changePublication's tests own
    // reading it with git.
    vi.spyOn(at.service.publication, "presentationHead").mockResolvedValue(HEAD);
    await at.confirmed();
    await at.service.merges.merge(TASK, at.guard());
    await at.pass();
    expect(at.open()?.members).toMatchObject([
      { taskId: TASK, body: presentationCommitMessage(STORY) },
    ]);

    const revised: ChangePresentation = {
      ...STORY,
      revision: 2,
      whatChanged: ["A date keeps the time zone it was written with."],
    };
    at.tasks.delivery.updateChangePresentation(TASK, (kept) => ({
      ...(kept as NonNullable<typeof kept>),
      revisions: [STORY, revised],
    }));

    // The next pass reads the batch's pull request, and the host takes 9 minutes to answer.
    const waiting: (() => void)[] = [];
    const pull = at.forge.pull.bind(at.forge);
    at.forge.pull = async (number: number): Promise<ForgePull> => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return pull(number);
    };
    const passing = at.pass();
    await settle();
    expect(waiting).toHaveLength(1);
    at.advance(9 * MINUTE);

    const requests = new RequestLimit({
      now: limitTimers.now,
      onLimit: () => undefined,
      schedule: limitTimers.schedule,
    });
    const walk = () =>
      requests.run(TASK, "show_merge_card", "inf:work:show-merge-card", () =>
        at.service.mergeCard.walk(TASK),
      );
    const behind = { project: "meter", kind: "pass", ran: "9m", ahead: 0 } as const;
    const walked = walk();
    await vi.waitFor(() =>
      expect(requests.steps(TASK)).toMatchObject([{ step: BATCH_TURN_WORDS.waiting(behind) }]),
    );
    turnTimers.advance(CREW_WRITE_TURN_MS);
    expect(await walked).toEqual({
      did: [],
      stop: {
        step: "publish",
        missing: BATCH_TURN_WORDS.dropped(behind, CREW_WRITE_TURN_MS),
        by: "app",
      },
    });

    waiting.shift()?.();
    await passing;
    at.forge.pull = pull;
    expect(at.open()?.members).toMatchObject([
      { taskId: TASK, body: presentationCommitMessage(STORY) },
    ]);

    expect(await walk()).toEqual({
      did: [MERGE_CARD_WORDS.batchConfirmed(BRANCH)],
      ready: { revision: 2, title: STORY.title, head: HEAD },
    });
    await at.pass();
    expect(at.open()?.members).toMatchObject([
      { taskId: TASK, body: presentationCommitMessage(revised) },
    ]);
  });
});
