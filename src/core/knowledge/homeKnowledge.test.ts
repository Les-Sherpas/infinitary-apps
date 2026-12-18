import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { startHomeKnowledge } from "./homeKnowledge";

/**
 * The home's standing directions read each project's name and folder alone
 * (INF-15070). The alpha.214 freeze record caught 1,208 main-thread stalls,
 * about 110 s, inside whole project views built while a batch's approvals
 * read the directions covering them: up to three views for each direction.
 */
describe("the home's standing directions", () => {
  it("names each direction's project and reaches its crew, building no project's view", () => {
    const db = openInMemoryDatabase();
    const fleet = scratchDir("infinitary-fleet-");
    for (const [id, name] of [
      ["repo-harbor", "harbor"],
      ["repo-dock", "dock"],
    ] as const)
      seedProject(db, {
        id,
        name,
        path: join(fleet, name),
        origin: `https://github.com/acme/${name}.git`,
        delivery: "queue-pr",
      });
    const repos = new RepoRegistry(db, fleet);
    const knowledge = startHomeKnowledge({
      db,
      paths: appPathsFor(scratchDir("infinitary-home-")),
      repos,
      tasks: new TaskService({ db, strict: true }),
      closingResolutionOf: () => undefined,
      broadcastEvent: () => {},
      now: () => 1_792_000_000_000,
    });
    knowledge.directions.change({
      op: "add",
      id: "harbor-green",
      scope: "repo-harbor",
      text: "Keep harbor's main check green before any release.",
      reason: "The captain asked.",
    });
    knowledge.directions.change({
      op: "add",
      id: "dock-journeys",
      scope: "repo-dock",
      text: "Run dock's journeys before every merge.",
      reason: "The captain asked.",
    });
    const get = vi.spyOn(repos, "get");
    const list = vi.spyOn(repos, "list");

    expect(
      knowledge.directions.applying("repo-harbor").map(({ id, scopeName }) => ({ id, scopeName })),
    ).toEqual([{ id: "harbor-green", scopeName: "harbor" }]);
    expect(
      knowledge.directions
        .standing({ kind: "crewmate", taskId: "t1", repoId: "repo-dock" })
        .map(({ id, scopeName }) => ({ id, scopeName })),
    ).toEqual([{ id: "dock-journeys", scopeName: "dock" }]);
    expect(get).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });
});
