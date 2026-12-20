import { describe, expect, it } from "vitest";
import {
  drained,
  fakeClockEachTest,
  notifyProse,
  setup,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { seedTask } from "../tasks/seedTask";

fakeClockEachTest();

/**
 * The wakes about started work in the backlog list only the moves the tools
 * take for it (INF-15889's approved plan, part wait-owner). The captain's
 * words: "the first mate needs to try to resolve such gaps by itself here,
 * not letting a meaningless decision reach the user". The crew-stop wake
 * offered update_task drop, which the tool refuses for started work, so the
 * first mate's one way without the captain failed and their card followed.
 *
 * Each case runs one move the crew-stop and next-move wakes name for a
 * change its crewmate stopped, through the first mate's real tools, and
 * reads the record.
 */
describe("the moves a crew-stop wake names are ones the tools take", () => {
  async function stopped() {
    const f = setup({ silent: true });
    seedTask(f.tasks, {
      id: "review",
      title: "Review outside pull request #519",
      status: "idle",
      startPolicy: "on-request",
      outcome: "The review waits for the accepted label.",
    });
    seedTask(f.tasks, {
      id: "send",
      title: "Send the accepted reply on #519",
      status: "queued",
      startPolicy: "on-request",
    });
    const moved = f.tasks.starts.setQueued("review", "unqueue-task", {
      actor: "crewmate",
      reason: "CONTRIBUTING.md says the review waits for the accepted label",
      stop: {
        by: "crewmate",
        why: "CONTRIBUTING.md says the review waits for the accepted label",
        until: "pull request #519 carries the accepted label",
        owner: "outside",
      },
    });
    if (!moved.ok || !moved.changed) throw new Error("the stop did not move it");
    // The first mate's tools exist once its session has taken a turn.
    notifyProse(f.db, f.agent, "[fm-op] task review stands still.", "agent", "review");
    await drained(f.session, 1);
    const run = async (tool: string, args: Record<string, unknown>) =>
      (await toolsOf(f.specs).get(tool)?.execute(tool, args))?.content[0]?.text ?? "";
    return { ...f, run };
  }

  it("links the wait with link_tasks blocks from the work whose close ends it", async () => {
    const f = await stopped();
    await f.run("link_tasks", { from: "send", to: "review", type: "blocks" });
    expect(f.tasks.graph.waitingOn("review").map((task) => task.id)).toEqual(["send"]);
  });

  it("records the captain's part with update_task captain_stop true", async () => {
    const f = await stopped();
    await f.run("update_task", { task: "review", captain_stop: true });
    const record = f.tasks.get("review");
    expect(record && f.tasks.starts.stoppedByCaptain(record)).toBe(true);
  });

  it("closes it with settle_task done why carried_on, naming the task that carries its work", async () => {
    const f = await stopped();
    await f.run("settle_task", {
      task_id: "review",
      mode: "done",
      why: "carried_on",
      carried_by: "send",
    });
    expect(f.tasks.get("review")?.status).toBe("done");
  });

  // Why the wakes on started work no longer name it.
  it("refuses update_task drop on started work, leaving it in the backlog", async () => {
    const f = await stopped();
    const text = await f.run("update_task", { task: "review", drop: true, reason: "not needed" });
    expect(text).toContain("a crewmate holds it");
    expect(f.tasks.get("review")?.status).toBe("active");
  });
});
