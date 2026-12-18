/**
 * The task's own change leads the changes on its branch (INF-15132). Readers
 * take the first change on the task's branch as its own - the approval of the
 * pull request it names now while it reads another (`taskPull`), and the
 * description guard where the project lives - so the merged pull request the
 * record keeps once the branch names the next never takes its place, whatever
 * ids the store draws.
 */
import { expect, it, vi } from "vitest";
import { HEAD, PR, settleWorld, TASK } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";

// Every id drawn sorts before the last, the worst case for a list that broke
// ties by id: the change kept later would lead the task's own.
const ids = vi.hoisted(() => ({ next: 0xffffffff }));
vi.mock("node:crypto", async (load) => {
  const crypto = await load<typeof import("node:crypto")>();
  return {
    ...crypto,
    randomUUID: () => `${(ids.next--).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`,
  };
});

it("lists the task's own change ahead of the merged pull request it named before", () => {
  const world = settleWorld();
  seedDelivery(world.tasks, TASK, { ci: "merged", headSha: HEAD });
  seedDelivery(world.tasks, TASK, {
    prNumber: PR + 1,
    prUrl: `https://github.com/o/meter/pull/${PR + 1}`,
    headSha: "b".repeat(40),
    ci: undefined,
    ciAt: undefined,
  });

  expect(
    world.tasks.changesFor(TASK).map((change) => [change.handle?.number, change.receipt?.outcome]),
  ).toEqual([
    [PR + 1, undefined],
    [PR, "merged"],
  ]);
});
