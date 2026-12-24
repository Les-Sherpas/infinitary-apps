import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { CORRECTION_CASES, CORRECTION_QUESTIONS } from "../decisions/correctionConsumer";
import type { StandIns } from "../standIns";
import { INBOX_GRACE_MS } from "../storage/inboxStore";
import { openHomeInbox, recoverHomeInbox } from "./homeInbox";

/** The home's inbox on a clock the test moves; opening it again on the same database is the next start. */
function setup(standIns: Pick<StandIns, "inboxGraceMs"> = {}) {
  const db = freshDatabase();
  const clock = { now: Date.UTC(2026, 11, 7, 1, 0) };
  const open = () => openHomeInbox({ db, now: () => clock.now, standIns });
  return { clock, open };
}

describe("the home's inbox", () => {
  // `StandIns.inboxGraceMs`: a development run may shorten the wait between delivery attempts.
  it.each([
    ["the design's wait", {}, INBOX_GRACE_MS],
    ["the shorter wait a development run sets", { inboxGraceMs: 40 }, 40],
  ])("offers an unanswered message again after %s", (_name, standIns, wait) => {
    const { clock, open } = setup(standIns);
    const inbox = open();
    const id = inbox.enqueue("task-1", "Keep the old headings.");
    inbox.markDelivered([id]);
    clock.now += wait - 1;
    expect(inbox.pending("task-1", clock.now)).toEqual([]);
    clock.now += 1;
    expect(inbox.pending("task-1", clock.now).map((row) => row.id)).toEqual([id]);
  });

  // docs/inbox.md, "A turn the app stops under twice": only a task's lane is
  // held, and the count runs before the corrections' own consumer is built.
  it("never holds the corrections' lanes for the app's own ends, as it holds a task's", () => {
    const { clock, open } = setup();
    let inbox = open();
    const rows = ["task-1", CORRECTION_QUESTIONS, CORRECTION_CASES].map((recipient) =>
      inbox.enqueue(recipient, "Which reading was right?"),
    );
    for (let ends = 0; ends < 2; ends++) {
      inbox.markDelivered(rows);
      clock.now += INBOX_GRACE_MS;
      inbox = open();
      recoverHomeInbox(inbox, { listActive: () => [] }, { endedUnexpectedly: true });
    }
    expect(inbox.crashHolds().map((hold) => hold.recipient)).toEqual(["task-1"]);
  });
});
