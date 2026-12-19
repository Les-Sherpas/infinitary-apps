import { describe, expect, it, vi } from "vitest";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import { seedProject } from "../workspace/seedProject";
import { TaskService } from "./taskService";

/**
 * What the ready sweep reads and writes on a pass with nothing to change
 * (docs/task-graph.md, "The ready query"). The sweep runs every minute and
 * after each close on the window's thread, so on a long record a read of a
 * project's settings, or a write that clears the reads the sweep shares,
 * holds the window.
 */

function setup() {
  const db = openInMemoryDatabase();
  seedProject(db, {
    id: "r1",
    name: "nimbus-api",
    path: "/fleet/nimbus-api",
    delivery: "direct-pr",
    addedAt: 1,
  });
  const tasks = new TaskService({
    db,
    repos: { get: (id) => (id === "r1" ? { delivery: "direct-pr" as const } : undefined) },
    now: () => 1_000,
    strict: true,
  });
  const work = (id: string, extra: Partial<Parameters<TaskService["create"]>[0]> = {}) =>
    tasks.create({ id, title: id.toUpperCase(), prompt: "p", repoId: null, ...extra });
  return { db, tasks, work };
}

function approve(tasks: TaskService, id: string) {
  seedDelivery(tasks, id, {
    mergeAuthorization: {
      version: 1,
      id: `approval-${id}`,
      generation: 1,
      issuer: "captain",
      at: 1,
      card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
      target: {
        repoId: "r1",
        host: "github.com",
        owner: "example",
        name: "nimbus-api",
        branch: "inf/first-part-a1b2",
        delivery: "direct-pr",
        method: "squash",
      },
      approvedHead: "0f3c9a1e4b7d2c6a8e5f1b3d9c7a2e4f6b8d0c1a",
      proceedWithOpen: false,
      status: "standing",
      lineage: [],
    },
  });
}

describe("the ready sweep's reads", () => {
  it("reads a waiting part's delivery policy once a sweep, and only while a wait is approved", () => {
    const { tasks, work } = setup();
    const first = work("first", { startPolicy: "on-request" });
    work("later", {
      blockedBy: ["first"],
      shape: { delivery_ask: "queue-pr", kind: "implement", start_at_approval: "first" },
    });
    work("plain", { blockedBy: ["first"] });
    const policies = vi.spyOn(tasks, "policiesOf");
    // The sweep lists the parts that start at approval for the ready query and again for its plan waits.
    const sweep = () =>
      tasks.readProjection(() => ({
        ready: tasks.graph.listReady().map((r) => r.id),
        awaitingParts: tasks.graph.listAwaitingPlanParts(),
      }));

    expect(sweep()).toEqual({ ready: [], awaitingParts: [] });
    expect(policies).not.toHaveBeenCalled();

    approve(tasks, first.id);
    expect(sweep()).toEqual({ ready: ["later"], awaitingParts: [] });
    expect(policies.mock.calls.map(([record]) => record?.id).sort()).toEqual(["later", "plain"]);
  });

  it("opens a write only when a side-effect task's wait has work to move to", () => {
    const { db, tasks, work } = setup();
    const plan = work("plan", { startPolicy: "on-request" });
    const tell = work("tell-item", {
      blockedBy: ["plan"],
      shape: { kind: "unclear", side_effect: true },
    });
    tasks.close(plan.id, { status: "done", reason: "answered", actor: "host" });
    const transactions = vi.spyOn(db, "transaction");

    expect(tasks.graph.carryAnswers("host")).toEqual([]);
    expect(transactions).not.toHaveBeenCalled();

    const build = work("build", {
      startPolicy: "on-request",
      shape: { kind: "implement", basis: plan.key },
    });
    transactions.mockClear();
    expect(
      tasks.graph
        .carryAnswers("host")
        .map(({ waiter, from, to }) => [waiter.id, from.id, to.map((t) => t.id)]),
    ).toEqual([[tell.id, plan.id, [build.id]]]);
    expect(transactions).toHaveBeenCalled();

    transactions.mockClear();
    expect(tasks.graph.carryAnswers("host")).toEqual([]);
    expect(transactions).not.toHaveBeenCalled();
  });

  it("opens a write for the container repair only while a closed container holds a live part", () => {
    const { db, tasks, work } = setup();
    work("stream", { startPolicy: "on-request" });
    work("part", { parentId: "stream", startPolicy: "on-request" });
    const transactions = vi.spyOn(db, "transaction");
    expect(tasks.reopenHeldContainers()).toEqual([]);
    expect(transactions).not.toHaveBeenCalled();

    tasks.close("stream", {
      status: "done",
      reason: "finished",
      actor: "host",
      data: { container: true },
    });
    transactions.mockClear();
    expect(tasks.reopenHeldContainers()).toEqual(["stream"]);
    expect(transactions).toHaveBeenCalled();
    expect(tasks.get("stream")).toMatchObject({ status: "open", closedReason: null });
  });
});
