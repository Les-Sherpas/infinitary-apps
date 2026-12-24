import { AsyncLocalStorage } from "node:async_hooks";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { HERE } from "@shared/deviceNames";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  commit,
  computerAccount,
  gate,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  world,
} from "../../../tests/helpers/placedWorld";
import { commitOf } from "../workspace/bundles";
import { git } from "../workspace/git";
import { taskOfBranch } from "../workspace/taskBranches";

// Formal verification, bounded check. Intent (INF-17471, from the held batch INF-17451
// diagnosed): a move back asked while the task's own branch arrives from the computer it
// runs on is not refused as if that branch were someone else's. The rule: whichever git step
// of the arrival a move back is asked at, it is refused for the branch only when what this
// Mac held under that name before the arrival was someone else's. Real home, computer,
// connection and git; each git step of the arrival is held in turn while the move is asked.

const steps = vi.hoisted(() => ({
  /** Told each git command before it runs; the command waits for what this answers. */
  before: undefined as
    | ((dir: string, args: readonly string[]) => Promise<void> | undefined)
    | undefined,
}));
vi.mock("../workspace/git", async (importOriginal) => {
  const real = await importOriginal<typeof import("../workspace/git")>();
  return {
    ...real,
    git: async (...call: Parameters<typeof real.git>) => {
      await steps.before?.(call[0], call[1]);
      return real.git(...call);
    },
  };
});
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

placedWorldHooks({
  now: () => Date.now(),
  reset: () => {
    steps.before = undefined;
  },
});

const TASK = "t-arrives";
const ANOTHER = "t-another";

/** What this Mac holds under the task's branch name before the arrival, and whether a move back may take it. */
const HELD_HERE = {
  nothing: { ours: true },
  "the task's branch": { ours: true },
  "the commit last received, unmarked": { ours: true },
  "another task's branch": { ours: false },
  "a branch nobody marked": { ours: false },
} as const;
type HeldHere = keyof typeof HELD_HERE;

/** Whose work a git command or a disk reading is for, read where it is made. */
const side = new AsyncLocalStorage<"arrival" | "ask">();

/** The task's turn runs on that computer, held open so a move asked now waits and can be cancelled. */
async function runningThere() {
  const project = await gitProject();
  let looked: (() => void) | undefined;
  const at = await world(() => project.forge(Buffer.from("")), {
    runsHere: true,
    signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
    served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
    homeCrew: {
      // The disk is the last thing the move's check reads before the branch.
      freeBytes: () => {
        if (side.getStore() === "ask") looked?.();
        return Number.MAX_SAFE_INTEGER;
      },
    },
  });
  const home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  const turn = gate();
  model([{ text: "Made the footer blue.", held: turn.held }]);
  await at.start(TASK, "Make the footer blue.", repo.id);
  await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("running");
  const branch = home.tasks.get(TASK)?.branch ?? "";
  const repoDir = home.tasks.get(TASK)?.repoDir ?? "";
  const there = at.folders(TASK).work;

  /** Asks the move back; `held` settles once its check has answered or waits behind the arrival. */
  const ask = () => {
    const reached = Promise.withResolvers<void>();
    let reads = 0;
    // Counted from inside the disk reading: a check that waits for nothing makes its
    // first git read of the branch in the same tick.
    looked = () => {
      const before = steps.before;
      steps.before = (dir, args) => {
        if (side.getStore() === "ask") reads++;
        return before?.(dir, args);
      };
      reached.resolve();
    };
    const asked = side.run("ask", () =>
      home.supervisor.moves.requestComputerMove(TASK, RUNS_ON_THIS_MAC, "captain"),
    );
    const waits = reached.promise.then(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      if (reads > 0) await asked;
    });
    return { asked, held: Promise.race([asked, waits]) };
  };
  return { at, home, project, repoDir, branch, there, turn, ask };
}

describe("a move back asked while the task's branch arrives", () => {
  it.each(Object.keys(HELD_HERE) as HeldHere[])(
    "is refused at a git step of the arrival only for someone else's branch: this Mac held %s",
    async (heldHere) => {
      const { home, project, repoDir, branch, there, turn, ask } = await runningThere();
      const ref = `refs/heads/${branch}`;
      const blank = await git(project.home, ["rev-parse", "HEAD^{tree}"]);
      const made = (message: string) =>
        git(project.home, [
          "-c",
          "user.name=Crewmate",
          "-c",
          "user.email=crew@localhost",
          "commit-tree",
          blank,
          "-p",
          project.main,
          "-m",
          message,
        ]);
      const received = await made("feat: a first footer");
      const theirs = await made("feat: someone else's footer");

      /** Puts this Mac and that computer where the arrival starts; answers the commit that arrives. */
      const prepare = async (work: "new" | "known", step: number) => {
        if (await commitOf(repoDir, ref)) await git(repoDir, ["branch", "-D", branch]);
        home.tasks.placement.recordHomeCopy(TASK, { sha: received, at: Date.now() });
        if (heldHere !== "nothing")
          await git(repoDir, ["update-ref", ref, HELD_HERE[heldHere].ours ? received : theirs]);
        const owner =
          heldHere === "the task's branch"
            ? TASK
            : heldHere === "another task's branch"
              ? ANOTHER
              : undefined;
        if (owner) await git(repoDir, ["config", `branch.${branch}.infinitaryTask`, owner]);
        // A commit this Mac already has arrives with no bundle, by another path through the landing.
        await git(there, ["reset", "--quiet", "--hard", project.main]);
        if (work === "known") return project.main;
        writeFileSync(join(there, "footer.html"), `<footer>${heldHere} ${step}</footer>\n`);
        return commit(there, `feat: footer ${step}`);
      };

      for (const work of ["new", "known"] as const) {
        const heldAt: string[] = [];
        for (let step = 1; ; step++) {
          const tip = await prepare(work, step);
          const reached = Promise.withResolvers<"held">();
          const release = Promise.withResolvers<void>();
          let count = 0;
          steps.before = (dir, args) => {
            if (side.getStore() !== "arrival" || dir !== repoDir || ++count !== step) return;
            heldAt.push(args.join(" "));
            reached.resolve("held");
            return release.promise;
          };
          const arrival = side.run("arrival", () => home.placed.bringBranchHome(TASK));
          if ((await Promise.race([reached.promise, arrival])) !== "held") break;
          const move = ask();
          await move.held;
          release.resolve();
          const asked = await move.asked;
          await arrival;
          steps.before = undefined;

          const where = `${heldHere}, ${work} work, held at step ${step}: git ${heldAt.at(-1)}`;
          if (HELD_HERE[heldHere].ours) {
            expect(asked, where).toMatchObject({ ok: true });
            expect(await commitOf(repoDir, ref), where).toBe(tip);
            expect(await taskOfBranch(repoDir, branch), where).toBe(TASK);
            await home.supervisor.moves.cancelComputerMove(TASK, "captain");
            await expect
              .poll(() => {
                const shape = home.tasks.get(TASK)?.shape;
                return shape?.computer_move ?? shape?.move_cancel;
              })
              .toBeUndefined();
          } else {
            expect(asked.ok, where).toBe(false);
            expect(asked.text, where).toContain(
              `The branch ${branch} is taken in this project on ${HERE.this}`,
            );
            expect(home.tasks.get(TASK)?.shape?.computer_move, where).toBeUndefined();
            expect(await commitOf(repoDir, ref), where).toBe(theirs);
          }
        }
        steps.before = undefined;
        // Both sides of the gap the refusal came from: before the write and between it and the mark.
        if (HELD_HERE[heldHere].ours) {
          expect(heldAt.some((args) => args.startsWith(`update-ref ${ref} `))).toBe(true);
          expect(heldAt).toContain(`config branch.${branch}.infinitaryTask ${TASK}`);
        }
      }
      turn.open();
      await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
    },
    60_000,
  );

  it("lands the task here when it is asked as its turn ends there, between its branch being written here and marked as the task's", async () => {
    const { home, repoDir, branch, there, turn, ask } = await runningThere();
    writeFileSync(join(there, "footer.html"), "<footer>blue</footer>\n");
    const tip = await commit(there, "feat: a blue footer");
    const written = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const mark = `config branch.${branch}.infinitaryTask ${TASK}`;
    steps.before = (dir, args) => {
      if (dir !== repoDir || args.join(" ") !== mark) return;
      written.resolve();
      return release.promise;
    };

    turn.open();
    await written.promise;
    expect(await commitOf(repoDir, `refs/heads/${branch}`)).toBe(tip);
    expect(await taskOfBranch(repoDir, branch)).toBeNull();
    await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
    const move = ask();
    await move.held;
    release.resolve();

    expect(await move.asked).toMatchObject({ ok: true });
    await expect
      .poll(() => home.tasks.get(TASK)?.shape?.computer_move, { timeout: 15_000 })
      .toBeUndefined();
    expect(home.tasks.get(TASK)?.deviceId ?? null).toBeNull();
    const cwd = home.tasks.get(TASK)?.worktreeDir ?? "";
    expect(await git(cwd, ["rev-parse", "HEAD"])).toBe(tip);
  }, 30_000);
});
