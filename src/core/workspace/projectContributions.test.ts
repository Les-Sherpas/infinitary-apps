import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import {
  CONTRIBUTION_MERGE_REFUSAL,
  CONTRIBUTION_WORDS,
  type ContributionProject,
  contributionTransport,
  preparedPublicationRemote,
  waitingForMaintainers,
} from "@shared/contributions";
import type { FmEvent } from "@shared/events";
import { englishOf } from "@shared/i18n/said";
import { PULL_REQUEST_COMMENTS_WAKE } from "@shared/pullComments";
import type { RepoView } from "@shared/repos";
import { MERGE_WORDS } from "@shared/vocabulary";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  completionBody,
  fakeCrewmate,
  intentOf,
  SETTLE_MERGE,
  setup,
} from "../../../tests/helpers/crewHarness";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { FakeForge } from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  createForgeResolver,
  type Forge,
  ForgeAllowanceSpent,
  type ForgeLocation,
  type ForgePull,
  ForgeWriteError,
} from "../forge";
import type { ContributionFacts, ForgeContributions } from "../forge/contributions";
import { WorkingCopies } from "../helper/workingCopies";
import { ChangeContext, projectOf } from "../orchestrator/changeContext";
import { createChangeDelivery } from "../orchestrator/changeDelivery";
import { contributionStatusLine } from "../orchestrator/settleWords";
import { taskContributesUpstream } from "../orchestrator/workShape";
import { appPathsFor } from "../paths";
import { type AppDatabase, openDatabase, openInMemoryDatabase } from "../storage/db";
import { migration as readRoutesAgain } from "../storage/migration-steps/contribution-routes-read-again";
import { MIGRATIONS } from "../storage/migrations";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { git, preserveWorktreeRemotes, taskRemoteName } from "./git";
import * as gitProcesses from "./gitProcess";
import { ProjectContributions } from "./projectContributions";
import { RepoRegistry } from "./repoRegistry";
import { seedProject } from "./seedProject";
import { WorkspaceService } from "./workspaceService";

vi.mock("../utilityQos", async (original) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(original),
);

// Integration budget (docs/test-cohorts.md, "Budgets"): real git, the slowest
// test (a prepared task kept while choosing upstream from a detached checkout)
// 2.402 s at its fastest of six Linux batch runs; five times rounds up to 15 s.
vi.setConfig({ testTimeout: 15_000 });

const databases: ReturnType<typeof openInMemoryDatabase>[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  vi.unstubAllEnvs();
});

/** Approved change D: real repositories prove the upstream base and fork-only branch push. */
async function fixture(imported = true, host = "github.com", saved?: AppDatabase) {
  const root = scratchDir("infinitary-contribution-route-");
  const gitConfig = join(root, "gitconfig");
  writeFileSync(gitConfig, "");
  vi.stubEnv("GIT_CONFIG_GLOBAL", gitConfig);
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  const paths = appPathsFor(join(root, "home"));
  const upstreamDir = join(root, "upstream.git");
  const forkDir = join(root, "fork.git");
  const seed = join(root, "seed");
  await git(root, ["init", "--bare", "--quiet", "--initial-branch=main", upstreamDir]);
  await git(root, ["clone", "--quiet", upstreamDir, seed]);
  const commit = async (dir: string, text: string) => {
    writeFileSync(join(dir, "README.md"), text);
    await git(dir, ["add", "README.md"]);
    await git(dir, [
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "user.name=Example contributor",
      "-c",
      "user.email=contributor@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "docs: update example",
    ]);
    return git(dir, ["rev-parse", "HEAD"]);
  };
  const forkMain = await commit(seed, "Original example\n");
  await git(seed, ["push", "--quiet", "origin", "main"]);
  await git(root, ["clone", "--bare", "--quiet", upstreamDir, forkDir]);
  const upstreamMain = await commit(seed, "Upstream improved after the fork\n");
  await git(seed, ["push", "--quiet", "origin", "main"]);
  const folder = join(root, "checkout");
  await git(root, ["clone", "--quiet", forkDir, folder]);
  const upstream: ContributionProject = {
    id: 1,
    fullName: "examples/project",
    origin: `https://${host}/examples/project.git`,
  };
  const fork: ContributionProject = {
    id: 2,
    fullName: "contributor/project",
    origin: `https://${host}/contributor/project.git`,
  };
  for (const [project, dir] of [
    [upstream, upstreamDir],
    [fork, forkDir],
  ] as const) {
    await git(folder, ["config", `url.${dir}.insteadOf`, project.origin]);
  }
  await git(folder, ["remote", "set-url", "origin", imported ? fork.origin : upstream.origin]);
  mkdirSync(paths.fleetDir, { recursive: true });
  const db = saved ?? openInMemoryDatabase();
  if (!saved) databases.push(db);
  const repos = new RepoRegistry(db, paths.fleetDir);
  const { repo } = await repos.setup({ kind: "adopt", path: folder });
  let existing: ContributionProject | null = imported ? fork : null;
  const create = vi.fn(async () => {
    existing = fork;
    return fork;
  });
  const operations: ForgeContributions = {
    inspect: async () =>
      imported
        ? { project: fork, canPush: true, owned: true, parent: upstream }
        : { project: upstream, canPush: false, owned: false },
    findFork: async () => existing,
    createFork: create,
  };
  const cards: Omit<Card, "author" | "priority" | "status" | "createdAt">[] = [];
  const notes: string[] = [];
  const noteOutcomes: string[] = [];
  const withdrawn: string[] = [];
  const events: FmEvent[] = [];
  const branchReader = vi.fn(async () => "main");
  const make = (
    hasWorkingCopy?: (repoId: string) => boolean,
    tasks?: TaskService,
    registry = repos,
  ) =>
    new ProjectContributions({
      hasWorkingCopy,
      repos: registry,
      tasks,
      broadcastEvent: (event) => events.push(event),
      forgeFor: (_repo: RepoView) => ({ contributions: operations, defaultBranch: branchReader }),
      raise: (card) => cards.push(card),
      withdraw: (id) => withdrawn.push(id),
      note: (text, outcome) => {
        notes.push(typeof text === "string" ? text : englishOf(text));
        if (outcome) noteOutcomes.push(outcome.outcome);
      },
    });
  const offer = () => {
    const card = cards.at(-1);
    if (!card) throw new Error("The project did not offer a choice");
    return card;
  };
  const choose = (card: (typeof cards)[number] | undefined, id: string) => {
    if (!card) throw new Error("The project did not offer a choice");
    const effect = card.actions.find((action) => action.id === id)?.effect;
    if (effect?.kind !== "host") throw new Error("Missing host choice");
    return effect.arg;
  };
  return {
    root,
    paths,
    repo,
    repos,
    db,
    folder,
    forkDir,
    upstreamDir,
    upstream,
    fork,
    upstreamMain,
    forkMain,
    commit,
    create,
    operations,
    branchReader,
    cards,
    notes,
    noteOutcomes,
    withdrawn,
    events,
    make,
    choose,
    offer,
  };
}

async function configuredTaskRemote(dir: string): Promise<string> {
  const branch = await git(dir, ["branch", "--show-current"]);
  return git(dir, ["config", "--get", `branch.${branch}.remote`]);
}

/**
 * Opens a task's pull request through the app's publication entry, which
 * prepares its contribution first as the app's does, against a GitHub stand-in
 * that records where it was asked to open.
 */
async function publishThroughApp(
  tasks: TaskService,
  repos: RepoRegistry,
  service: ProjectContributions,
  task: { id: string; branch: string; head: string },
) {
  const locations: ForgeLocation[] = [];
  const open = vi.fn(async () => ({
    number: 1,
    url: "https://github.com/contributor/project/pull/1",
    branch: task.branch,
    headSha: task.head,
  }));
  const forgeFor = createForgeResolver({
    github: (location) => {
      locations.push(location);
      return {
        kind: "github",
        host: "github.com",
        place: "GitHub",
        changeFor: async () => null,
        defaultBranch: async () => "main",
        openChange: open,
      } as unknown as Forge;
    },
  });
  const said = await createChangeDelivery({
    tasks,
    repos,
    forgeFor,
    prepareContribution: (taskId) => service.prepareTask(taskId, tasks),
  }).publication.open(task.id, {
    title: "docs: update an example",
    body: "An example change.",
  });
  const opened = locations.at(-1);
  const located = new ChangeContext({ tasks, repos, forgeFor }).locate(task.id);
  if ("said" in located) throw new Error(located.said);
  return { said, open, opened, checksOf: projectOf(located) };
}

describe("approved once-per-project contribution consent", () => {
  // Regression: an effective local-only delivery never needs contribution discovery or loses its ordinary completion path.
  it("leaves local-only publication independent of host reads and an inherited contribution route", async () => {
    const world = await fixture(false);
    const tasks = new TaskService({ db: world.db, strict: true });
    const task = seedTask(tasks, {
      id: "local-publication",
      title: "Update locally",
      repoId: world.repo.id,
      status: "queued",
      shape: { kind: "chore", delivery_ask: "local-only" },
    });
    const inspect = vi
      .spyOn(world.operations, "inspect")
      .mockRejectedValue(new Error("No host read is needed for local work"));
    const service = world.make();
    expect(await service.prepareTask(task.id, tasks)).toBeUndefined();
    world.repos.setContribution(world.repo.id, {
      upstream: world.upstream,
      fork: world.fork,
      destination: "upstream",
    });
    tasks.delivery.recordChangeEvidence(task.id, {
      contribution: world.repos.get(world.repo.id)?.contribution,
    });
    expect(await service.prepareTask(task.id, tasks)).toBeUndefined();
    const current = tasks.get(task.id);
    expect(taskContributesUpstream(current, world.repos.get(world.repo.id))).toBe(false);
    expect(world.cards).toHaveLength(0);
    expect(inspect).not.toHaveBeenCalled();
  });

  it("keeps the ordinary local merge card on a contributing project", async () => {
    const world = await fixture(false);
    const crewmate = fakeCrewmate();
    const harness = setup(crewmate);
    const { repo } = await harness.repos.setup({ kind: "adopt", path: world.folder });
    harness.repos.configure(repo.id, { autonomy: false });
    harness.repos.setContribution(repo.id, {
      upstream: world.upstream,
      fork: world.fork,
      destination: "upstream",
    });
    try {
      const { taskId } = await harness.supervisor.intake.commission({
        title: "Keep this change local",
        repoId: repo.id,
        intent: intentOf("Update the local example without publishing it"),
        shape: { delivery_ask: "local-only", rigor_ask: "quick" },
      });
      await vi.waitFor(() => expect(harness.specs[0]?.onCard).toBeDefined());
      await harness.specs[0]?.onCard?.({
        requiredActions: [],
        title: "The local example is updated",
        body: completionBody("<p>The local example is updated and checked.</p>"),
        actions: [{ id: "merge", default: true, effect: SETTLE_MERGE }],
      });
      crewmate.finishPrompt();
      await vi.waitFor(() => {
        const card = harness
          .cards()
          .find(
            (shown) => shown.taskId === taskId && shown.title === "The local example is updated",
          );
        expect(card?.actions.find((action) => action.id === "merge")).toMatchObject({
          label: MERGE_WORDS.land,
          effect: SETTLE_MERGE,
        });
      });
    } finally {
      await harness.supervisor.disposeAll();
    }
  });

  // Regression: a successful ordinary inspection survives reopening and later unavailable sign-ins.
  it.each([true, null])(
    "retains a direct project inspection with pushability %s",
    async (canPush) => {
      const world = await fixture(false);
      const inspect = vi
        .spyOn(world.operations, "inspect")
        .mockResolvedValue({ project: world.upstream, canPush, owned: false });
      await world.make().discover(world.repo.id);
      expect(new RepoRegistry(world.db, world.paths.fleetDir).get(world.repo.id)).toMatchObject({
        contributionChecked: true,
      });
      expect(world.repos.get(world.repo.id)?.contribution).toBeUndefined();
      inspect.mockRejectedValue(new Error("The host is offline after discovery"));
      const tasks = new TaskService({ db: world.db, strict: true });
      const task = seedTask(tasks, {
        id: "ordinary-publication",
        title: "Update the project",
        repoId: world.repo.id,
        status: "queued",
      });
      expect(await world.make().prepareTask(task.id, tasks)).toBeUndefined();
      expect(inspect).toHaveBeenCalledTimes(1);
      expect(world.cards).toHaveLength(0);
      expect(world.events).toHaveLength(0);
      world.repos.configure(world.repo.id, {
        origin: "https://github.com/examples/other-project.git",
      });
      expect(world.repos.get(world.repo.id)?.contributionChecked).toBeUndefined();
    },
  );

  // Regression: a transport rewrite alone does not make ordinary local commits lose dispatch precedence.
  it("keeps local-branch-wins with pushInsteadOf and no explicit push address", async () => {
    const world = await fixture();
    const local = await world.commit(world.folder, "A local commit ahead of fork main\n");
    await git(world.folder, [
      "config",
      `url.${world.upstreamDir}.pushInsteadOf`,
      world.fork.origin,
    ]);
    expect(await git(world.folder, ["remote", "get-url", "--push", "origin"])).not.toBe(
      world.fork.origin,
    );
    const workspace = new WorkspaceService(world.paths, { pool: false });
    expect((await workspace.dispatchBase(world.folder)).sha).toBe(local);
  });

  // The first choice applies only to new work; INA-37 also requires opening from matching shared and worktree origins.
  it.each([
    { destination: "upstream" as const, scoped: false, checkout: "task" },
    { destination: "fork" as const, scoped: false, checkout: "task" },
    { destination: "upstream" as const, scoped: true, checkout: "task" },
    { destination: "fork" as const, scoped: true, checkout: "task" },
    { destination: "upstream" as const, scoped: false, checkout: "other" },
    { destination: "upstream" as const, scoped: false, checkout: "detached" },
  ])(
    "preserves a prepared task while first choosing $destination with scoped config $scoped and checkout $checkout",
    async ({ destination, scoped, checkout }) => {
      const world = await fixture();
      const sshFork = "git@github.com:contributor/project.git";
      const sshUpstream = "git@github.com:examples/project.git";
      await git(world.folder, ["config", "--add", `url.${world.forkDir}.insteadOf`, sshFork]);
      await git(world.folder, [
        "config",
        "--add",
        `url.${world.upstreamDir}.insteadOf`,
        sshUpstream,
      ]);
      await git(world.folder, ["remote", "set-url", "origin", sshFork]);
      world.repos.configure(world.repo.id, { origin: sshFork });
      if (scoped) {
        await git(world.folder, ["config", "extensions.worktreeConfig", "true"]);
        await git(world.folder, ["config", "--worktree", "remote.origin.url", sshFork]);
        await git(world.folder, ["config", "--worktree", "remote.origin.pushurl", ""]);
      }
      const workspace = new WorkspaceService(world.paths);
      const old = await workspace.createTaskWorktree("before-first-choice", world.folder);
      const warm = await workspace.createTaskWorktree("warm-before-first-choice", world.folder);
      await workspace.removeTaskWorktree(warm);
      await workspace.poolSettled();
      if (checkout === "other") {
        await git(old.cwd, ["checkout", "--quiet", "-b", "person-branch"]);
        await git(old.cwd, ["config", "branch.person-branch.remote", "origin"]);
        await git(old.cwd, ["config", "branch.person-branch.pushRemote", "origin"]);
        await git(old.cwd, ["config", "branch.person-branch.merge", "refs/heads/main"]);
      } else if (checkout === "detached") await git(old.cwd, ["checkout", "--quiet", "--detach"]);
      const otherSettings = await git(old.cwd, [
        "config",
        "--get-regexp",
        "^branch\\.person-branch\\.",
      ]).catch(() => "");
      const tasks = new TaskService({ db: world.db, strict: true });
      const record = seedTask(tasks, {
        id: old.taskId,
        title: "Existing fork work",
        repoId: world.repo.id,
        repoDir: world.folder,
        worktreeDir: old.cwd,
        branch: old.branch,
        status: "idle",
      });
      const service = world.make(() => existsSync(old.cwd), tasks);
      await service.discover(world.repo.id);
      await service.answer(
        world.choose(
          world.offer(),
          destination === "upstream" ? "contribute-upstream" : "keep-fork",
        ),
      );
      const selectedOrigin = destination === "upstream" ? sshUpstream : sshFork;
      expect(world.notes.at(-1)).toContain("New tasks");
      expect(world.repos.get(world.repo.id)?.origin).toBe(selectedOrigin);
      expect(await git(world.folder, ["config", "--local", "--get", "remote.origin.url"])).toBe(
        selectedOrigin,
      );
      expect(
        await git(old.cwd, [
          "config",
          "--get",
          `remote.${await git(old.cwd, ["config", "--get", `branch.${old.branch}.remote`])}.url`,
        ]),
      ).toBe(sshFork);
      expect(
        await git(world.folder, ["config", "--get", "extensions.worktreeConfig"]).catch(() => ""),
      ).toBe(scoped ? "true" : "");
      if (scoped)
        expect(
          await git(world.folder, ["config", "--worktree", "--get", "remote.origin.url"]),
        ).toBe(sshFork);
      expect(
        await git(old.cwd, ["config", "--get-regexp", "^branch\\.person-branch\\."]).catch(
          () => "",
        ),
      ).toBe(otherSettings);
      expect(await git(old.cwd, ["remote"])).not.toContain(taskRemoteName("person-branch"));
      await git(old.cwd, ["checkout", "--quiet", old.branch]);
      const oldHead = await world.commit(old.cwd, "Keep the old task in its original fork\n");
      await git(old.cwd, ["push", "--quiet"]);
      expect(await git(world.forkDir, ["rev-parse", `refs/heads/${old.branch}`])).toBe(oldHead);
      await expect(
        git(world.upstreamDir, ["show-ref", "--verify", `refs/heads/${old.branch}`]),
      ).rejects.toThrow();
      type OpenRequest = Parameters<Forge["openChange"]>[0];
      const open = vi.fn(async (location: ForgeLocation, request: OpenRequest) => ({
        number: 1,
        url: `https://${location.host}/${location.owner}/${location.name}/pull/1`,
        branch: request.branch,
        headSha: oldHead,
      }));
      const forgeFor = createForgeResolver({
        github: (location) =>
          Object.assign(new FakeForge(), {
            change: null,
            openChange: (request: OpenRequest) => open(location, request),
          }),
      });
      const { publication } = createChangeDelivery({ tasks, repos: world.repos, forgeFor });
      const openPrepared = () =>
        publication.open(record.id, {
          title: "docs: keep prepared work in its original project",
          body: "A prepared task keeps its target.",
        });
      const scopedFork = scoped && destination === "fork";
      const observe = async (said: string) => {
        if (!scopedFork || process.env.INFINITARY_WORKTREE_ORIGIN_PROOF !== "1") return;
        console.info(
          JSON.stringify({
            originConfig: await git(world.folder, [
              "config",
              "--show-scope",
              "--get-all",
              "remote.origin.url",
            ]),
            said,
            requests: open.mock.calls.map(([{ owner, name }, { branch, base }]) => ({
              owner,
              name,
              branch,
              base,
            })),
          }),
        );
      };
      if (scopedFork) {
        // Either scope can contain the conflicting URL; inspecting only one would miss it.
        for (const scope of ["--local", "--worktree"]) {
          await git(world.folder, ["config", scope, "remote.origin.url", sshUpstream]);
          const said = await openPrepared();
          await observe(said);
          expect(said).toContain("The checkout does not use the approved project address.");
          expect(open).not.toHaveBeenCalled();
          await git(world.folder, ["config", scope, "remote.origin.url", sshFork]);
        }
      }
      const said = await openPrepared();
      await observe(said);
      expect(said).toMatch(/^Opened pull request #1 /);
      expect(open, said).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ owner: "contributor", name: "project" }),
        expect.objectContaining({ branch: old.branch, base: "main" }),
      );
      expect(open.mock.calls[0]?.[0].source).toBeUndefined();
      const next = seedTask(tasks, {
        id: "after-first-choice",
        title: "New work",
        repoId: world.repo.id,
        status: "queued",
      });
      expect(await service.prepareTask(next.id, tasks, false)).toBeUndefined();
      expect(tasks.get(next.id)?.delivery?.contribution?.destination).toBe(destination);
      const fresh = await workspace.createTaskWorktree(
        next.id,
        world.folder,
        undefined,
        preparedPublicationRemote(tasks.get(next.id)),
      );
      expect(fresh.acquired?.source).toBe("pool");
      expect(
        await git(fresh.cwd, [
          "config",
          "--get",
          `remote.${await configuredTaskRemote(fresh.cwd)}.url`,
        ]),
      ).toBe(selectedOrigin);
      expect(await git(fresh.cwd, ["rev-parse", "HEAD"])).toBe(
        destination === "upstream" ? world.upstreamMain : world.forkMain,
      );
      expect(await git(world.forkDir, ["rev-parse", "refs/heads/main"])).toBe(world.forkMain);
      const oldRemote = await git(old.cwd, ["config", "--get", `branch.${old.branch}.remote`]);
      await workspace.removeTaskWorktree(old);
      await expect(git(world.folder, ["remote", "get-url", oldRemote])).rejects.toThrow();
      await workspace.poolSettled();
      await workspace.deletionsSettled();
    },
  );

  // Regression: task routes are independent even when their copies are acquired concurrently.
  it("binds concurrent working copies to their own declared push routes", async () => {
    const world = await fixture(false);
    await git(world.folder, ["config", "remote.origin.pushurl", world.fork.origin]);
    const workspace = new WorkspaceService(world.paths, { pool: false });
    const [forked, direct] = await Promise.all([
      workspace.createTaskWorktree("independent-fork", world.folder, undefined, {
        origin: world.upstream.origin,
        pushOrigin: world.fork.origin,
      }),
      workspace.createTaskWorktree("independent-direct", world.folder, undefined, {
        origin: world.upstream.origin,
      }),
    ]);
    const forkHead = await world.commit(forked.cwd, "The fork task keeps its declared route\n");
    const directHead = await world.commit(
      direct.cwd,
      "The direct task ignores the shared fork route\n",
    );
    await Promise.all([git(forked.cwd, ["push", "--quiet"]), git(direct.cwd, ["push", "--quiet"])]);
    expect(await git(world.forkDir, ["rev-parse", `refs/heads/${forked.branch}`])).toBe(forkHead);
    expect(await git(world.upstreamDir, ["rev-parse", `refs/heads/${direct.branch}`])).toBe(
      directHead,
    );
    await expect(
      git(world.forkDir, ["show-ref", "--verify", `refs/heads/${direct.branch}`]),
    ).rejects.toThrow();
    await expect(
      git(world.upstreamDir, ["show-ref", "--verify", `refs/heads/${forked.branch}`]),
    ).rejects.toThrow();
  });

  // Regression: copying Git routes must not expand credentials or expose address secrets through child arguments or task metadata.
  it("keeps private Git-address values out of arguments and publication metadata", async () => {
    const world = await fixture(false);
    const workspace = new WorkspaceService(world.paths, { pool: false });
    const privateOrigin =
      "https://fixture-user:stand-in-password@github.com/examples/project.git?token=stand-in-query";
    await git(world.folder, [
      "config",
      "--add",
      `url.${world.upstreamDir}.insteadOf`,
      privateOrigin,
    ]);
    await git(world.folder, ["remote", "set-url", "origin", privateOrigin]);
    world.repos.configure(world.repo.id, { origin: privateOrigin });
    const tasks = new TaskService({ db: world.db, strict: true });
    const argumentsSeen: string[][] = [];
    const run = gitProcesses.runGitProcess;
    const spy = vi
      .spyOn(gitProcesses, "runGitProcess")
      .mockImplementation((file, args, options) => {
        argumentsSeen.push([...args]);
        return run(file, args, options);
      });
    try {
      const old = await workspace.createTaskWorktree("private-address", world.folder);
      const task = seedTask(tasks, {
        id: old.taskId,
        title: "Keep a private transport",
        repoId: world.repo.id,
        repoDir: world.folder,
        worktreeDir: old.cwd,
        branch: old.branch,
        status: "idle",
      });

      await world.make(() => true, tasks).discover(world.repo.id);
      await preserveWorktreeRemotes(world.folder, [{ dir: old.cwd, branch: old.branch }]);
      expect(tasks.get(task.id)?.delivery?.publicationOrigin).toBe(world.upstream.origin);
      expect(contributionTransport(world.fork, privateOrigin)).toBe(world.fork.origin);
      const remote = await configuredTaskRemote(old.cwd);
      expect(await git(old.cwd, ["config", "--get", `remote.${remote}.url`])).toBe(privateOrigin);
      expect(tasks.get(task.id)?.delivery?.publicationPushOrigin).toBe(world.upstream.origin);
      const config = await git(old.cwd, [
        "rev-parse",
        "--path-format=absolute",
        "--git-path",
        "config",
      ]);
      expect(statSync(config).mode & 0o077).toBe(0);
      expect(await git(old.cwd, ["remote", "get-url", "--push", remote])).toBe(world.upstreamDir);
      expect(
        argumentsSeen
          .flat()
          .some((arg) => arg.includes("stand-in-password") || arg.includes("stand-in-query")),
      ).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  // Regression: cleanup removes only the app's fork push route, not another user-configured destination.
  it("clears managed fork push addresses before project address changes and removal", async () => {
    const world = await fixture(false);
    const service = world.make();
    await service.discover(world.repo.id);
    await service.answer(world.choose(world.offer(), "make-fork"));
    await git(world.folder, [
      "config",
      "--add",
      "remote.origin.pushurl",
      "https://github.com/examples/another-project.git",
    ]);
    await service.clearPushAddress(world.repo.id);
    expect(await git(world.folder, ["config", "--get-all", "remote.origin.pushurl"])).toBe(
      "https://github.com/examples/another-project.git",
    );
    world.repos.configure(world.repo.id, {
      origin: "https://github.com/examples/another-project.git",
    });
    expect(world.repos.get(world.repo.id)?.contribution).toBeUndefined();
    world.repos.unregister(world.repo.id);
    expect(await git(world.folder, ["config", "--get-all", "remote.origin.pushurl"])).toBe(
      "https://github.com/examples/another-project.git",
    );
  });

  // N2/N4/N5 and the settled F4 decision: own task routing, not person-owned worktree format or transport.
  it("keeps split push transport and restores it without pinning a person's linked copy", async () => {
    const world = await fixture(false);
    const sshUpstream = "git@github.com:examples/project.git";
    const sshFork = "git@github.com:contributor/project.git";
    for (const [address, dir] of [
      [sshUpstream, world.upstreamDir],
      [sshFork, world.forkDir],
    ] as const)
      await git(world.folder, ["config", "--add", `url.${dir}.insteadOf`, address]);
    await git(world.folder, ["config", "remote.origin.pushurl", sshUpstream]);
    const personal = join(world.root, "person-linked-copy");
    await git(world.folder, ["worktree", "add", "-b", "person-work", personal]);
    const personalHead = await git(personal, ["rev-parse", "HEAD"]);
    const personalConfig = await git(personal, [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "config.worktree",
    ]);
    const tasks = new TaskService({ db: world.db, strict: true });
    const service = world.make(() => false, tasks);
    await service.discover(world.repo.id);
    await service.answer(world.choose(world.offer(), "make-fork"));
    expect(await git(world.folder, ["config", "--get", "remote.origin.url"])).toBe(
      world.upstream.origin,
    );
    expect(await git(world.folder, ["config", "--get", "remote.origin.pushurl"])).toBe(sshFork);
    const notes = world.notes.length;
    await service.discover(world.repo.id);
    expect(world.notes).toHaveLength(notes);
    const record = seedTask(tasks, {
      id: "split-transport",
      title: "Use the existing push transport",
      repoId: world.repo.id,
      status: "queued",
    });
    await service.prepareTask(record.id, tasks);
    const workspace = new WorkspaceService(world.paths, { pool: false });
    const task = await workspace.createTaskWorktree(
      record.id,
      world.folder,
      undefined,
      preparedPublicationRemote(tasks.get(record.id)),
    );
    const remote = await configuredTaskRemote(task.cwd);
    expect(await git(task.cwd, ["config", "--get", `remote.${remote}.pushurl`])).toBe(sshFork);
    // Even a person's matching-push default must not send the folder's newer main to fork main.
    await git(world.folder, ["config", "push.default", "matching"]);
    const head = await world.commit(task.cwd, "Keep the selected SSH push transport\n");
    await git(task.cwd, ["push", "--quiet"]);
    expect(await git(world.forkDir, ["rev-parse", `refs/heads/${task.branch}`])).toBe(head);
    expect(await git(world.forkDir, ["rev-parse", "refs/heads/main"])).toBe(world.forkMain);
    await workspace.removeTaskWorktree(task);
    await workspace.deletionsSettled();
    await expect(git(world.folder, ["remote", "get-url", remote])).rejects.toThrow();
    await service.clearPushAddress(world.repo.id);
    expect(await git(world.folder, ["config", "--get", "remote.origin.pushurl"])).toBe(sshUpstream);
    await service.choose(world.repo.id, "fork");
    const afterChoice = world.notes.length;
    await service.discover(world.repo.id);
    expect(world.notes).toHaveLength(afterChoice);
    expect(await git(world.folder, ["config", "--get", "remote.origin.pushurl"])).toBe(sshUpstream);
    await service.clearPushAddress(world.repo.id);
    world.repos.unregister(world.repo.id);
    expect(await git(personal, ["config", "--get", "remote.origin.pushurl"])).toBe(sshUpstream);
    expect(await git(personal, ["rev-parse", "HEAD"])).toBe(personalHead);
    expect(await git(personal, ["branch", "--show-current"])).toBe("person-work");
    expect(existsSync(personalConfig)).toBe(false);
    expect(
      await git(world.folder, ["config", "--get", "extensions.worktreeConfig"]).catch(() => ""),
    ).toBe("");
    expect(await git(world.folder, ["config", "--get", "core.bare"])).toBe("false");
    expect(
      await git(world.folder, ["config", "--get", "infinitary.contributionPush"]).catch(() => ""),
    ).toBe("");
  });

  // Regression: a definite host refusal is retryable; the uncertain-create test below still owns no-repeat.
  it("allows another explicit fork attempt after a definite refusal", async () => {
    const world = await fixture(false);
    world.create.mockRejectedValueOnce(
      new ForgeWriteError("failed", "permission", "The host refused to create the fork."),
    );
    const service = world.make();
    await service.discover(world.repo.id);
    await service.answer(world.choose(world.offer(), "make-fork"));
    expect(world.repos.get(world.repo.id)?.contribution?.creationAttempted).toBe(false);
    await service.answer(world.choose(world.offer(), "make-fork"));
    expect(world.create).toHaveBeenCalledTimes(2);
    expect(world.repos.get(world.repo.id)?.contribution?.fork).toEqual(world.fork);
    expect(world.events.at(-1)).toMatchObject({ type: "repo_configured", repoId: world.repo.id });
  });

  // A spent allowance is the host refusing before it did anything, as Bitbucket's 429 on its workspace reads.
  it("allows another explicit fork attempt after the host's allowance ran out", async () => {
    const world = await fixture(false);
    world.create.mockRejectedValueOnce(
      new ForgeAllowanceSpent(Date.now() + 60_000, "The host's hourly allowance is spent."),
    );
    const service = world.make();
    await service.discover(world.repo.id);
    await service.answer(world.choose(world.offer(), "make-fork"));
    expect(world.repos.get(world.repo.id)?.contribution?.creationAttempted).toBe(false);
    await service.answer(world.choose(world.offer(), "make-fork"));
    expect(world.create).toHaveBeenCalledTimes(2);
    expect(world.repos.get(world.repo.id)?.contribution?.fork).toEqual(world.fork);
  });

  it("a work computer fetches upstream but sends its task branch only to the owned fork", async () => {
    const world = await fixture(false);
    const config = join(world.root, "computer-gitconfig");
    writeFileSync(
      config,
      (
        [
          [world.upstream, world.upstreamDir],
          [world.fork, world.forkDir],
        ] as const
      )
        .map(([project, dir]) => `[url "${dir}"]\n\tinsteadOf = ${project.origin}\n`)
        .join(""),
    );
    vi.stubEnv("GIT_CONFIG_GLOBAL", config);
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    const computer = new WorkingCopies(join(world.root, "work-computer"), { pool: false });
    const task = await computer.prepare("remote-contribution", {
      origin: world.upstream.origin,
      pushOrigin: world.fork.origin,
    });
    expect(await git(task.dir, ["rev-parse", "HEAD"])).toBe(world.upstreamMain);
    const changed = await world.commit(task.dir, "The work computer's contribution\n");
    await git(task.dir, ["push", "--quiet"]);
    expect(await git(world.forkDir, ["rev-parse", `refs/heads/${task.branch}`])).toBe(changed);
    expect(await git(world.forkDir, ["rev-parse", "refs/heads/main"])).toBe(world.forkMain);
    expect(await git(world.upstreamDir, ["rev-parse", "refs/heads/main"])).toBe(world.upstreamMain);
    // Regression: reusing this clone for a direct project must clear only its shared push route.
    const ordinary = await computer.prepare("remote-direct", { origin: world.upstream.origin });
    expect(await git(ordinary.dir, ["remote", "get-url", "--push", "--all", "origin"])).toBe(
      world.upstreamDir,
    );
    expect(
      await git(task.dir, [
        "remote",
        "get-url",
        "--push",
        "--all",
        await configuredTaskRemote(task.dir),
      ]),
    ).toBe(world.forkDir);
    const continued = await world.commit(task.dir, "Continue the already-prepared fork task\n");
    await git(task.dir, ["push", "--quiet"]);
    expect(await git(world.forkDir, ["rev-parse", `refs/heads/${task.branch}`])).toBe(continued);
    const directHead = await world.commit(ordinary.dir, "A new direct task\n");
    await git(ordinary.dir, ["push", "--quiet", "origin", ordinary.branch]);
    expect(await git(world.upstreamDir, ["rev-parse", `refs/heads/${ordinary.branch}`])).toBe(
      directHead,
    );
    await expect(
      git(world.upstreamDir, ["show-ref", "--verify", `refs/heads/${task.branch}`]),
    ).rejects.toThrow();
  });
  it("accepts GitHub's canonical spelling of an imported fork without losing its route", async () => {
    const home = await fixture();
    home.repos.configure(home.repo.id, {
      origin: home.fork.origin.replace(home.fork.fullName, home.fork.fullName.toUpperCase()),
    });
    await home.make().discover(home.repo.id);
    expect(home.repos.get(home.repo.id)?.contribution).toMatchObject({
      destination: null,
      fork: home.fork,
    });
    home.repos.configure(home.repo.id, { origin: home.fork.origin });
    expect(home.repos.get(home.repo.id)?.contribution?.fork).toEqual(home.fork);
  });

  // INF-5186 piece 5: Bitbucket reads a workspace and repository name without
  // regard to case, as GitHub does.
  it("accepts Bitbucket's spelling of an imported fork in another case without losing its route", async () => {
    const home = await fixture(true, "bitbucket.org");
    expect(home.repos.get(home.repo.id)?.host?.kind).toBe("bitbucket");
    home.repos.configure(home.repo.id, {
      origin: home.fork.origin.replace(home.fork.fullName, home.fork.fullName.toUpperCase()),
    });
    await home.make().discover(home.repo.id);
    expect(home.repos.get(home.repo.id)?.contribution).toMatchObject({
      destination: null,
      fork: home.fork,
    });
  });

  it("makes a Bitbucket fork only after the consent click and contributes from it", async () => {
    const world = await fixture(false, "bitbucket.org");
    const service = world.make();
    await service.discover(world.repo.id);
    expect(world.create).not.toHaveBeenCalled();
    await service.answer(world.choose(world.cards[0], "make-fork"));
    expect(world.create).toHaveBeenCalledTimes(1);
    expect(world.repos.get(world.repo.id)?.contribution).toMatchObject({
      destination: "upstream",
      fork: world.fork,
    });
  });

  it("waits for an in-flight target choice before capturing a new task's contribution route", async () => {
    const world = await fixture();
    const service = world.make();
    await service.discover(world.repo.id);
    const tasks = new TaskService({ db: world.db, strict: true });
    const task = seedTask(tasks, {
      id: "choice-in-flight",
      title: "Contribute an example",
      repoId: world.repo.id,
      status: "queued",
    });
    let finishBranch: (branch: string) => void = () => {
      throw new Error("No branch read is pending");
    };
    const branch = new Promise<string>((resolve) => {
      finishBranch = resolve;
    });
    world.branchReader.mockImplementationOnce(() => branch);
    const choice = service.choose(world.repo.id, "upstream");
    expect(world.branchReader).toHaveBeenCalledTimes(1);
    const prepared = service.prepareTask(task.id, tasks, false);
    expect(tasks.get(task.id)?.delivery?.contribution).toBeUndefined();
    finishBranch("main");
    await choice;
    expect(await prepared).toBeUndefined();
    expect(tasks.get(task.id)?.delivery?.contribution).toMatchObject({
      destination: "upstream",
      fork: world.fork,
    });
    expect(await git(world.folder, ["remote", "get-url", "origin"])).toBe(world.upstreamDir);
  });

  it("keeps ordinary offline starts free of host discovery until add or publication needs it", async () => {
    const world = await fixture(false);
    const tasks = new TaskService({ db: world.db, strict: true });
    const task = seedTask(tasks, {
      id: "ordinary-start",
      title: "Update an example",
      repoId: world.repo.id,
      status: "queued",
    });
    const inspect = vi.spyOn(world.operations, "inspect");
    expect(await world.make().prepareTask(task.id, tasks, false)).toBeUndefined();
    expect(inspect).not.toHaveBeenCalled();
  });
  // INF-9146: a task that started before its project's fork route was first read must
  // publish through the fork, not ask for write access to the original.
  it("routes a task started before its project's fork route was read through the fork", async () => {
    const world = await fixture(false);
    vi.spyOn(world.operations, "findFork").mockResolvedValue(world.fork);
    const workspace = new WorkspaceService(world.paths, { pool: false });
    const started = await workspace.createTaskWorktree("started-unrouted", world.folder);
    const tasks = new TaskService({ db: world.db, strict: true });
    seedTask(tasks, {
      id: started.taskId,
      title: "Contribute an example",
      repoId: world.repo.id,
      repoDir: world.folder,
      worktreeDir: started.cwd,
      branch: started.branch,
      status: "idle",
    });
    expect(await world.make(undefined, tasks).prepareTask(started.taskId, tasks)).toBeUndefined();
    expect(world.repos.get(world.repo.id)?.contribution).toMatchObject({
      destination: "upstream",
      fork: world.fork,
    });
    expect(tasks.get(started.taskId)?.delivery).toMatchObject({
      contribution: { destination: "upstream", upstream: world.upstream, fork: world.fork },
      publicationOrigin: world.upstream.origin,
      publicationPushOrigin: world.fork.origin,
    });
    const changed = await world.commit(started.cwd, "A contribution from an early task\n");
    await git(started.cwd, ["push", "--quiet"]);
    expect(await git(world.forkDir, ["rev-parse", `refs/heads/${started.branch}`])).toBe(changed);
    await expect(
      git(world.upstreamDir, ["show-ref", "--verify", `refs/heads/${started.branch}`]),
    ).rejects.toThrow();
  });

  // INF-9146: tasks already saved with the original's address and no contribution recover.
  it("repairs a live task saved with the original's address and no contribution", async () => {
    const world = await fixture(false);
    vi.spyOn(world.operations, "findFork").mockResolvedValue(world.fork);
    const workspace = new WorkspaceService(world.paths, { pool: false });
    const started = await workspace.createTaskWorktree("saved-unrouted", world.folder, undefined, {
      origin: world.upstream.origin,
      pushOrigin: world.upstream.origin,
    });
    const tasks = new TaskService({ db: world.db, strict: true });
    seedTask(tasks, {
      id: started.taskId,
      title: "Contribute an example",
      repoId: world.repo.id,
      repoDir: world.folder,
      worktreeDir: started.cwd,
      branch: started.branch,
      status: "idle",
    });
    tasks.delivery.recordChangeEvidence(started.taskId, {
      publicationOrigin: world.upstream.origin,
      publicationPushOrigin: world.upstream.origin,
    });
    const service = world.make(undefined, tasks);
    await service.discover(world.repo.id);
    expect(tasks.get(started.taskId)?.delivery?.contribution).toBeUndefined();
    expect(await service.prepareTask(started.taskId, tasks)).toBeUndefined();
    expect(tasks.get(started.taskId)?.delivery).toMatchObject({
      contribution: { destination: "upstream", upstream: world.upstream, fork: world.fork },
      publicationOrigin: world.upstream.origin,
      publicationPushOrigin: world.fork.origin,
    });
    const changed = await world.commit(started.cwd, "A contribution from a saved task\n");
    await git(started.cwd, ["push", "--quiet"]);
    expect(await git(world.forkDir, ["rev-parse", `refs/heads/${started.branch}`])).toBe(changed);
    await expect(
      git(world.upstreamDir, ["show-ref", "--verify", `refs/heads/${started.branch}`]),
    ).rejects.toThrow();
  });

  it("does not spend an old fork consent after the project's address changes", async () => {
    const world = await fixture(false);
    const service = world.make();
    await service.discover(world.repo.id);
    const oldConsent = world.choose(world.offer(), "make-fork");
    const origin = "https://github.com/examples/other-project.git";
    await git(world.folder, ["remote", "set-url", "origin", origin]);
    world.repos.configure(world.repo.id, { origin });
    expect(world.repos.get(world.repo.id)?.contribution).toBeUndefined();
    await service.answer(oldConsent);
    expect(world.create).not.toHaveBeenCalled();
    expect(world.repos.get(world.repo.id)?.origin).toBe(origin);
  });

  it("refuses a fork identity that would send the sign-in to another host", async () => {
    const world = await fixture();
    world.operations.inspect = async () => ({
      project: world.fork,
      canPush: true,
      owned: true,
      parent: { ...world.upstream, origin: "https://other.example/examples/project.git" },
    });
    await expect(world.make().discover(world.repo.id)).rejects.toThrow("own host");
    expect(world.create).not.toHaveBeenCalled();
    expect(world.repos.get(world.repo.id)?.contribution).toBeUndefined();
  });
  it("watches maintainer activity and the confirmed external outcome without writing a merge", async () => {
    const world = await fixture();
    await world.make().discover(world.repo.id);
    await world.make().answer(world.choose(world.offer(), "contribute-upstream"));
    const tasks = new TaskService({ db: world.db, strict: true });
    const task = seedTask(tasks, {
      id: "watched-contribution",
      title: "Contribute an example",
      repoId: world.repo.id,
      repoDir: world.folder,
      worktreeDir: world.folder,
      branch: "contribution",
      status: "idle",
    });
    const change = {
      number: 1,
      url: "https://github.com/examples/project/pull/1",
      branch: task.branch,
      headSha: world.upstreamMain,
      title: "docs: contribute an example",
    };
    let pull: ForgePull = {
      number: change.number,
      state: "open",
      merged: false,
      headSha: change.headSha,
      branch: change.branch,
      base: "main",
      readiness: "clean",
      updatedAt: "2026-11-10T20:00:00Z",
    };
    tasks.delivery.recordChangeEvidence(task.id, {
      contribution: world.repos.get(world.repo.id)?.contribution,
      prNumber: change.number,
      prUrl: change.url,
      contributionState: { number: change.number, state: "open" },
    });
    const putIn = vi.fn();
    const forge = {
      kind: "github",
      host: "github.com",
      place: "GitHub",
      hasChecks: true,
      changeFor: async () => (pull.state === "open" ? change : null),
      checks: async () => ({
        complete: true,
        items: [{ name: "example check", state: "success" }],
      }),
      pull: async () => pull,
      pullComments: async () => [],
      label: () => `#${change.number}`,
      url: () => change.url,
      putIn,
    } as unknown as Forge;
    const steer = vi.fn();
    // Review INF-4479's N1: with Pull request comments on, a crewmate whose
    // conversation opened without its guidance still hears maintainer activity,
    // and one told of it hears comments through the comment wake instead.
    const delivery = createChangeDelivery({
      tasks,
      repos: world.repos,
      forgeFor: () => forge,
      steer,
      commentsWatched: () => true,
    });
    await delivery.checks.readWatched(task.id);
    expect(waitingForMaintainers(tasks.get(task.id)?.delivery)).toBe(true);
    await delivery.checks.readWatched(task.id);
    expect(steer).not.toHaveBeenCalled();
    pull = { ...pull, updatedAt: "2026-11-10T20:01:00Z" };
    await delivery.checks.readWatched(task.id);
    expect(steer).toHaveBeenCalledTimes(1);
    expect(steer.mock.calls[0]?.[1].facts).toMatchObject({
      kind: "contribution-updated",
      state: "open",
    });
    tasks.delivery.recordChangeEvidence(task.id, { servedWakes: [PULL_REQUEST_COMMENTS_WAKE] });
    pull = { ...pull, updatedAt: "2026-11-10T20:02:00Z" };
    await delivery.checks.readWatched(task.id);
    expect(steer).toHaveBeenCalledTimes(1);
    pull = { ...pull, state: "closed", merged: true };
    await delivery.checks.readWatched(task.id);
    expect(tasks.get(task.id)?.delivery?.contributionState?.state).toBe("merged");
    expect(waitingForMaintainers(tasks.get(task.id)?.delivery)).toBe(false);
    const merged = tasks.get(task.id);
    if (!merged) throw new Error("The contribution record was lost");
    expect(contributionStatusLine(merged)).toContain(CONTRIBUTION_WORDS.merged);
    expect(putIn).not.toHaveBeenCalled();
  });
  it("refuses both direct and reviewed contribution merges before reaching the host", async () => {
    const world = await fixture();
    const service = world.make();
    await service.discover(world.repo.id);
    await service.answer(world.choose(world.offer(), "contribute-upstream"));
    const tasks = new TaskService({ db: world.db, strict: true });
    const task = seedTask(tasks, {
      id: "contributor",
      title: "Contribute an example",
      repoId: world.repo.id,
      repoDir: world.folder,
      worktreeDir: world.folder,
      branch: "contribution",
      status: "idle",
    });
    tasks.delivery.recordChangeEvidence(task.id, {
      contribution: world.repos.get(world.repo.id)?.contribution,
    });
    tasks.delivery.recordPermissionRecords(task.id, {
      mergeReviews: [
        {
          id: "named-review",
          kind: "github",
          host: "github.com",
          owner: "examples",
          name: "project",
          number: 1,
          headSha: world.upstreamMain,
          base: "main",
          branch: "contribution",
          method: "squash",
          title: "docs: contribute an example",
          at: Date.now(),
        },
      ],
    });
    const forgeFor = vi.fn(() => {
      throw new Error("A contributor must not reach the merge writer");
    });
    const delivery = createChangeDelivery({ tasks, repos: world.repos, forgeFor });
    expect(await delivery.merges.merge(task.id)).toEqual({
      ok: false,
      text: CONTRIBUTION_MERGE_REFUSAL,
    });
    expect(await delivery.reviews.reviewGate(task.id, "named-review")).toBe(
      CONTRIBUTION_MERGE_REFUSAL,
    );
    expect(await delivery.reviews.mergeReview(task.id, "named-review")).toEqual({
      ok: false,
      text: CONTRIBUTION_MERGE_REFUSAL,
    });
    expect(forgeFor).not.toHaveBeenCalled();
  });
  it("asks for an imported fork's destination, persists it, starts upstream and pushes only a task branch to the fork", async () => {
    const world = await fixture();
    // Approved fork-only pushes must not depend on the person's Git defaults.
    await git(world.folder, ["config", "push.autoSetupRemote", "false"]);
    await git(world.folder, ["config", "push.default", "simple"]);
    const service = world.make();
    await service.discover(world.repo.id);
    expect(world.cards).toHaveLength(1);
    const tasks = new TaskService({ db: world.db, strict: true });
    const snapshot = seedTask(tasks, {
      id: "selected-route",
      title: "Contribute an example",
      repoId: world.repo.id,
      status: "queued",
    });
    expect(await service.prepareTask(snapshot.id, tasks, false)).toContain("captain's choice");
    expect(world.repos.get(world.repo.id)?.contribution?.destination).toBeNull();
    expect(world.create).not.toHaveBeenCalled();
    await service.answer(world.choose(world.cards[0], "contribute-upstream"));
    expect(world.noteOutcomes).toEqual(["applied"]);
    expect(await service.prepareTask(snapshot.id, tasks, false)).toBeUndefined();
    expect(tasks.get(snapshot.id)?.delivery?.contribution?.destination).toBe("upstream");
    expect(world.repos.get(world.repo.id)?.origin).toBe(world.upstream.origin);
    expect(
      new RepoRegistry(world.db, world.paths.fleetDir).get(world.repo.id)?.contribution,
    ).toMatchObject({ destination: "upstream", fork: world.fork });
    const workspace = new WorkspaceService(world.paths, { pool: false });
    const task = await workspace.createTaskWorktree(
      snapshot.id,
      world.folder,
      undefined,
      preparedPublicationRemote(tasks.get(snapshot.id)),
    );
    expect(await git(task.cwd, ["rev-parse", "HEAD"])).toBe(world.upstreamMain);
    const changed = await world.commit(task.cwd, "A contribution\n");
    await git(task.cwd, ["push", "--quiet"]);
    expect(await git(world.forkDir, ["rev-parse", `refs/heads/${task.branch}`])).toBe(changed);
    expect(await git(world.forkDir, ["rev-parse", "refs/heads/main"])).toBe(world.forkMain);
    expect(await git(world.upstreamDir, ["rev-parse", "refs/heads/main"])).toBe(world.upstreamMain);
    await expect(
      git(world.upstreamDir, ["show-ref", "--verify", `refs/heads/${task.branch}`]),
    ).rejects.toThrow();
    const changeTarget = world.make(() => existsSync(task.cwd));
    await expect(changeTarget.choose(world.repo.id, "fork")).rejects.toThrow(
      "Finish the project's current code tasks",
    );
    await workspace.removeTaskWorktree(task);
    await changeTarget.choose(world.repo.id, "fork");
    expect(world.repos.get(world.repo.id)?.origin).toBe(world.fork.origin);
    expect(world.repos.get(world.repo.id)?.contribution?.destination).toBe("fork");
    expect(tasks.get(snapshot.id)?.delivery?.contribution?.destination).toBe("upstream");
  });

  it("creates a fork only after the consent click and reuses it after reopening the project owner", async () => {
    const world = await fixture(false);
    const service = world.make();
    await service.discover(world.repo.id);
    expect(world.create).not.toHaveBeenCalled();
    expect(world.offer().actions.map((action) => action.label)).toContain(
      CONTRIBUTION_WORDS.makeFork,
    );
    await service.answer(world.choose(world.cards[0], "make-fork"));
    expect(world.noteOutcomes).toEqual(["applied"]);
    expect(world.create).toHaveBeenCalledTimes(1);
    await world.make().discover(world.repo.id);
    expect(world.create).toHaveBeenCalledTimes(1);
    expect(world.repos.get(world.repo.id)?.contribution).toMatchObject({
      destination: "upstream",
      fork: world.fork,
    });
  });

  it("never repeats a fork creation whose result is uncertain", async () => {
    const world = await fixture(false);
    world.create.mockRejectedValue(new Error("The connection ended after sending the request"));
    const service = world.make();
    await service.discover(world.repo.id);
    await service.answer(world.choose(world.cards[0], "make-fork"));
    expect(world.repos.get(world.repo.id)?.contribution?.creationAttempted).toBe(true);
    await world.make().discover(world.repo.id);
    await service.answer(world.choose(world.cards.at(-1), "make-fork"));
    expect(world.create).toHaveBeenCalledTimes(1);
    expect(world.notes.at(-1)).toContain("No create request was repeated");
  });

  it("releases a project held by the fork card once the sign-in can push to it", async () => {
    const world = await fixture(false);
    const tasks = new TaskService({ db: world.db, strict: true });
    const service = world.make(undefined, tasks);
    await service.discover(world.repo.id);
    const task = seedTask(tasks, {
      id: "held-start",
      title: "Update an example",
      repoId: world.repo.id,
      status: "queued",
    });
    expect(await service.prepareTask(task.id, tasks, false)).toContain(
      "contribution card needs the captain's choice",
    );
    world.operations.inspect = async () => ({
      project: world.upstream,
      canPush: true,
      owned: false,
    });
    expect(await service.prepareTask(task.id, tasks, false)).toBeUndefined();
    expect(world.repos.get(world.repo.id)?.contribution).toBeUndefined();
    expect(world.withdrawn).toEqual([world.offer().id]);
    expect(world.create).not.toHaveBeenCalled();
  });

  // The ask: a project whose origin is a fork another owner keeps, such as a
  // team's, which the sign-in can push to, records the repository it was forked
  // from, so Settings, Projects, Target project offers Original project.
  it("records a team fork's original project, holding nothing, and contributes upstream once chosen", async () => {
    const world = await fixture();
    // What GitHub reads for an organization's fork a member can push to
    // (providers/github/contributions.test.ts).
    world.operations.inspect = async () => ({
      project: world.fork,
      canPush: true,
      owned: false,
      parent: world.upstream,
    });
    const tasks = new TaskService({ db: world.db, strict: true });
    const service = world.make(undefined, tasks);
    await service.discover(world.repo.id);
    expect(world.repos.get(world.repo.id)?.contribution).toEqual({
      upstream: world.upstream,
      fork: world.fork,
      destination: "fork",
      chosen: false,
    });
    expect(world.cards).toEqual([]);
    expect(world.repos.get(world.repo.id)?.origin).toBe(world.fork.origin);
    // The person's own push setting, which an address the app wrote would override.
    const pushedDir = join(world.root, "pushed.git");
    await git(world.root, ["clone", "--bare", "--quiet", world.forkDir, pushedDir]);
    await git(world.folder, ["config", `url.${pushedDir}.pushInsteadOf`, world.fork.origin]);
    const workspace = new WorkspaceService(world.paths, { pool: false });
    const team = await workspace.createTaskWorktree("team-start", world.folder);
    const first = seedTask(tasks, {
      id: team.taskId,
      title: "Update an example",
      repoId: world.repo.id,
      repoDir: world.folder,
      worktreeDir: team.cwd,
      branch: team.branch,
      status: "idle",
    });
    const teamHead = await world.commit(team.cwd, "A change in the team's fork\n");
    await git(team.cwd, ["push", "--quiet", "origin", "HEAD"]);
    expect(await git(pushedDir, ["rev-parse", `refs/heads/${team.branch}`])).toBe(teamHead);
    await expect(
      git(world.forkDir, ["show-ref", "--verify", `refs/heads/${team.branch}`]),
    ).rejects.toThrow();
    const published = await publishThroughApp(tasks, world.repos, service, {
      id: first.id,
      branch: team.branch,
      head: teamHead,
    });
    expect(published.open, published.said).toHaveBeenCalledWith(
      expect.objectContaining({ branch: team.branch, base: "main" }),
    );
    expect(published.opened).toMatchObject({ owner: "contributor", name: "project" });
    expect(published.opened?.source).toBeUndefined();
    expect(tasks.get(first.id)?.delivery?.publicationOrigin).toBeUndefined();
    expect(tasks.get(first.id)?.delivery?.contribution).toBeUndefined();
    // The project, not an address, owns the task's checks, so its check policy applies.
    expect(published.checksOf).toEqual({ project: world.repo.id });
    await workspace.removeTaskWorktree(team);
    await service.choose(world.repo.id, "upstream");
    expect(world.repos.get(world.repo.id)?.origin).toBe(world.upstream.origin);
    const later = seedTask(tasks, {
      id: "contribution-start",
      title: "Contribute an example",
      repoId: world.repo.id,
      status: "queued",
    });
    expect(await service.prepareTask(later.id, tasks, false)).toBeUndefined();
    expect(tasks.get(later.id)?.delivery?.contribution).toEqual({
      upstream: world.upstream,
      fork: world.fork,
      destination: "upstream",
    });
    const copy = await workspace.createTaskWorktree(
      later.id,
      world.folder,
      undefined,
      preparedPublicationRemote(tasks.get(later.id)),
    );
    expect(await git(copy.cwd, ["rev-parse", "HEAD"])).toBe(world.upstreamMain);
    const changed = await world.commit(copy.cwd, "A contribution from the team's fork\n");
    await git(copy.cwd, ["push", "--quiet"]);
    expect(await git(world.forkDir, ["rev-parse", `refs/heads/${copy.branch}`])).toBe(changed);
    await expect(
      git(world.upstreamDir, ["show-ref", "--verify", `refs/heads/${copy.branch}`]),
    ).rejects.toThrow();
    await workspace.removeTaskWorktree(copy);
  });

  // The same ask for a project held by the fork card: once its sign-in can push
  // and it is itself a fork, it records its original project as a first read would.
  it("records the original project of a held project that is a fork once the sign-in can push to it", async () => {
    const world = await fixture(false);
    const tasks = new TaskService({ db: world.db, strict: true });
    const service = world.make(undefined, tasks);
    await service.discover(world.repo.id);
    const task = seedTask(tasks, {
      id: "held-start",
      title: "Update an example",
      repoId: world.repo.id,
      status: "queued",
    });
    expect(await service.prepareTask(task.id, tasks, false)).toContain(
      "contribution card needs the captain's choice",
    );
    const raised = world.cards.length;
    const held = world.repos.get(world.repo.id)?.contribution;
    const original: ContributionProject = {
      id: 7,
      fullName: "maintainers/project",
      origin: "https://github.com/maintainers/project.git",
    };
    // A parent on another host is refused before anything is saved, so the
    // card that explains the hold stays.
    world.operations.inspect = async () => ({
      project: world.upstream,
      canPush: true,
      owned: false,
      parent: { ...original, origin: "https://gitlab.com/maintainers/project.git" },
    });
    await expect(service.prepareTask(task.id, tasks, false)).rejects.toThrow("own host");
    expect(world.repos.get(world.repo.id)?.contribution).toEqual(held);
    expect(world.withdrawn).toEqual([]);
    world.operations.inspect = async () => ({
      project: world.upstream,
      canPush: true,
      owned: false,
      parent: original,
    });
    expect(await service.prepareTask(task.id, tasks, false)).toBeUndefined();
    expect(world.repos.get(world.repo.id)?.contribution).toEqual({
      upstream: original,
      fork: world.upstream,
      destination: "fork",
      chosen: false,
    });
    expect(world.withdrawn).toEqual([world.offer().id]);
    expect(world.cards).toHaveLength(raised);
    expect(tasks.get(task.id)?.delivery?.publicationOrigin).toBeUndefined();
    expect(world.create).not.toHaveBeenCalled();
  });

  // Kept from before team forks were read: a held project the host now reads
  // as the person's own fork stays on its hold and fork card. Recording that
  // fork here would save its route after a working-copy wait in which
  // Settings can change the project's address.
  it("keeps a held project on its fork card when the host now reads it as the person's own fork", async () => {
    const world = await fixture(false);
    const tasks = new TaskService({ db: world.db, strict: true });
    const service = world.make(undefined, tasks);
    await service.discover(world.repo.id);
    const task = seedTask(tasks, {
      id: "held-start",
      title: "Update an example",
      repoId: world.repo.id,
      status: "queued",
    });
    expect(await service.prepareTask(task.id, tasks, false)).toContain(
      "contribution card needs the captain's choice",
    );
    const held = world.repos.get(world.repo.id)?.contribution;
    const card = world.offer();
    world.operations.inspect = async () => ({
      project: world.upstream,
      canPush: true,
      owned: true,
      parent: {
        id: 7,
        fullName: "maintainers/project",
        origin: "https://github.com/maintainers/project.git",
      },
    });
    expect(await service.prepareTask(task.id, tasks, false)).toContain(
      "contribution card needs the captain's choice",
    );
    expect(world.repos.get(world.repo.id)?.contribution).toEqual(held);
    expect(world.offer().id).toBe(card.id);
    expect(world.offer().actions.map((action) => action.id)).toEqual(
      card.actions.map((action) => action.id),
    );
    expect(world.withdrawn).toEqual([]);
    expect(tasks.get(task.id)?.delivery?.publicationOrigin).toBeUndefined();
    expect(world.create).not.toHaveBeenCalled();
  });

  // The same ask for a team fork added before the fix, which the earlier rule
  // marked read with no route: the upgrade has it read again.
  it("reads a project marked read with no route again after the upgrade, and keeps saved routes", async () => {
    const dir = tmpUserData();
    const older = openDatabase(dir, MIGRATIONS.indexOf(readRoutesAgain));
    const world = await fixture(true, "github.com", older);
    world.repos.markContributionChecked(world.repo.id);
    const ownedFork = {
      upstream: {
        id: 50,
        fullName: "examples/other",
        origin: "https://github.com/examples/other.git",
      },
      fork: {
        id: 51,
        fullName: "contributor/other",
        origin: "https://github.com/contributor/other.git",
      },
      destination: null,
    };
    seedProject(older, {
      id: "other",
      name: "other",
      path: join(world.root, "other"),
      setupKind: "adopt",
      origin: ownedFork.fork.origin,
    });
    world.repos.setContribution("other", ownedFork);
    older.close();
    const db = openDatabase(dir);
    databases.push(db);
    const repos = new RepoRegistry(db, world.paths.fleetDir);
    expect(repos.get(world.repo.id)?.contributionChecked).toBe(true);
    expect(repos.readsContributionAgain(world.repo.id)).toBe(true);
    expect(repos.get("other")?.contribution).toEqual(ownedFork);
    expect(repos.readsContributionAgain("other")).toBe(false);
    const tasks = new TaskService({ db, strict: true });
    const service = world.make(undefined, tasks, repos);
    const workspace = new WorkspaceService(world.paths, { pool: false });
    const published = async (id: string) => {
      const copy = await workspace.createTaskWorktree(id, world.folder);
      seedTask(tasks, {
        id: copy.taskId,
        title: "Update an example",
        repoId: world.repo.id,
        repoDir: world.folder,
        worktreeDir: copy.cwd,
        branch: copy.branch,
        status: "idle",
      });
      const head = await world.commit(copy.cwd, `A change for ${id}\n`);
      const result = await publishThroughApp(tasks, repos, service, {
        id: copy.taskId,
        branch: copy.branch,
        head,
      });
      expect(result.open, result.said).toHaveBeenCalledWith(
        expect.objectContaining({ branch: copy.branch, base: "main" }),
      );
      expect(result.opened).toMatchObject({ owner: "contributor", name: "project" });
      expect(tasks.get(copy.taskId)?.delivery?.publicationOrigin).toBeUndefined();
      expect(result.checksOf).toEqual({ project: world.repo.id });
      await workspace.removeTaskWorktree(copy);
    };
    // A host that cannot be read keeps the earlier answer, so the publication goes on.
    world.operations.inspect = async () => {
      throw new Error("GitHub did not answer");
    };
    await published("upgraded-unread");
    expect(repos.get(world.repo.id)?.contribution).toBeUndefined();
    expect(repos.readsContributionAgain(world.repo.id)).toBe(true);
    world.operations.inspect = async () => ({
      project: world.fork,
      canPush: true,
      owned: false,
      parent: world.upstream,
    });
    await published("upgraded-read");
    expect(repos.get(world.repo.id)?.contribution).toEqual({
      upstream: world.upstream,
      fork: world.fork,
      destination: "fork",
      chosen: false,
    });
    expect(repos.readsContributionAgain(world.repo.id)).toBe(false);
  });

  // The upgrade's read looks only for the team's fork the earlier rule
  // missed: a project it read with no route keeps publishing as it did,
  // whatever else the host answers now.
  it.each([
    { reading: "push access lost", facts: { canPush: false, owned: false } },
    { reading: "now an owned fork", facts: { canPush: true, owned: true, parent: true } },
  ])(
    "keeps an upgraded project read with no route as it was when the host reads $reading",
    async ({ facts }) => {
      const dir = tmpUserData();
      const older = openDatabase(dir, MIGRATIONS.indexOf(readRoutesAgain));
      const world = await fixture(true, "github.com", older);
      world.repos.markContributionChecked(world.repo.id);
      older.close();
      const db = openDatabase(dir);
      databases.push(db);
      const repos = new RepoRegistry(db, world.paths.fleetDir);
      const tasks = new TaskService({ db, strict: true });
      const service = world.make(undefined, tasks, repos);
      world.operations.inspect = async () => ({
        project: world.fork,
        canPush: facts.canPush,
        owned: facts.owned,
        ...(facts.parent ? { parent: world.upstream } : {}),
      });
      const findFork = vi.spyOn(world.operations, "findFork");
      const workspace = new WorkspaceService(world.paths, { pool: false });
      const copy = await workspace.createTaskWorktree("upgraded-direct", world.folder);
      seedTask(tasks, {
        id: copy.taskId,
        title: "Update an example",
        repoId: world.repo.id,
        repoDir: world.folder,
        worktreeDir: copy.cwd,
        branch: copy.branch,
        status: "idle",
      });
      const head = await world.commit(copy.cwd, "A change in an upgraded project\n");
      const result = await publishThroughApp(tasks, repos, service, {
        id: copy.taskId,
        branch: copy.branch,
        head,
      });
      expect(result.open, result.said).toHaveBeenCalledWith(
        expect.objectContaining({ branch: copy.branch, base: "main" }),
      );
      expect(result.opened).toMatchObject({ owner: "contributor", name: "project" });
      expect(repos.get(world.repo.id)?.contribution).toBeUndefined();
      expect(repos.get(world.repo.id)?.contributionChecked).toBe(true);
      expect(repos.readsContributionAgain(world.repo.id)).toBe(false);
      expect(repos.get(world.repo.id)?.origin).toBe(world.fork.origin);
      expect(world.cards).toEqual([]);
      expect(findFork).not.toHaveBeenCalled();
      expect(tasks.get(copy.taskId)?.delivery?.publicationOrigin).toBeUndefined();
      await workspace.removeTaskWorktree(copy);
    },
  );

  // An unchosen route describes the fork it was read from, so Settings must
  // not keep showing My fork once the project's address is the original's.
  it("drops a team fork's unchosen route when the project's address moves to its original", async () => {
    const world = await fixture();
    world.operations.inspect = async () => ({
      project: world.fork,
      canPush: true,
      owned: false,
      parent: world.upstream,
    });
    await world.make().discover(world.repo.id);
    world.repos.configure(world.repo.id, { origin: "git@github.com:contributor/project.git" });
    expect(world.repos.get(world.repo.id)?.contribution?.chosen).toBe(false);
    world.repos.configure(world.repo.id, { origin: world.upstream.origin });
    expect(world.repos.get(world.repo.id)?.contribution).toBeUndefined();
    expect(world.repos.get(world.repo.id)?.contributionChecked).toBeUndefined();
  });

  // The bug: a host read that waited while Settings changed the project's
  // address saved the answer it got for the old address on the new one.
  it.each([
    { case: "the upgrade's read finding a team's fork", read: "upgrade", answer: "team" },
    { case: "the upgrade's read finding no route", read: "upgrade", answer: "direct" },
    {
      case: "the upgrade's read finding a team's fork once the address is set back",
      read: "upgrade",
      answer: "team",
      back: true,
    },
    { case: "a first read finding a team's fork", read: "first", answer: "team" },
    { case: "a first read finding no route", read: "first", answer: "direct" },
    { case: "a held project's read finding push access", read: "held", answer: "pushable" },
  ] as const)(
    "keeps $case off a project whose address Settings changed while it waited",
    async (row) => {
      let world: Awaited<ReturnType<typeof fixture>>;
      let repos: RepoRegistry;
      if (row.read === "upgrade") {
        const dir = tmpUserData();
        const older = openDatabase(dir, MIGRATIONS.indexOf(readRoutesAgain));
        world = await fixture(true, "github.com", older);
        world.repos.markContributionChecked(world.repo.id);
        older.close();
        const db = openDatabase(dir);
        databases.push(db);
        repos = new RepoRegistry(db, world.paths.fleetDir);
        expect(repos.readsContributionAgain(world.repo.id)).toBe(true);
      } else {
        world = await fixture(row.read === "first");
        repos = world.repos;
      }
      const service = world.make(undefined, undefined, repos);
      if (row.read === "held") {
        await service.discover(world.repo.id);
        expect(repos.get(world.repo.id)?.contribution?.fork).toBeNull();
      }
      const raised = world.cards.length;
      const facts: ContributionFacts =
        row.answer === "team"
          ? { project: world.fork, canPush: true, owned: false, parent: world.upstream }
          : row.answer === "direct"
            ? { project: world.fork, canPush: true, owned: false }
            : { project: world.upstream, canPush: true, owned: false };
      let answer: (facts: ContributionFacts) => void = () => {};
      let asked: () => void = () => {};
      const reading = new Promise<void>((resolve) => {
        asked = resolve;
      });
      world.operations.inspect = () =>
        new Promise((resolve) => {
          answer = resolve;
          asked();
        });
      const discovery = service.discover(world.repo.id);
      await reading;
      const before = repos.get(world.repo.id)?.origin;
      repos.configure(world.repo.id, { origin: "https://github.com/maintainers/elsewhere.git" });
      if ("back" in row) repos.configure(world.repo.id, { origin: before });
      answer(facts);
      await discovery;
      expect(repos.get(world.repo.id)?.contribution).toBeUndefined();
      expect(repos.get(world.repo.id)?.contributionChecked).toBeUndefined();
      expect(repos.readsContributionAgain(world.repo.id)).toBe(false);
      expect(world.cards).toHaveLength(raised);
      expect(world.withdrawn).toEqual([]);
    },
  );

  // The captain chose Build locally for the fork card's Not now.
  it("builds the fork card's held tasks locally after Not now, and asks again for a later task", async () => {
    const world = await fixture(false);
    const tasks = new TaskService({ db: world.db, strict: true, repos: world.repos });
    const service = world.make(undefined, tasks);
    await service.discover(world.repo.id);
    seedTask(tasks, {
      id: "a-review",
      title: "Review an example",
      repoId: world.repo.id,
      status: "queued",
      shape: { kind: "review" },
    });
    const held = seedTask(tasks, {
      id: "held-start",
      title: "Update an example",
      repoId: world.repo.id,
      status: "queued",
      shape: { kind: "fix" },
    });
    expect(await service.prepareTask(held.id, tasks, false)).toContain(
      "contribution card needs the captain's choice",
    );
    const notNow = world.offer().actions.find((action) => action.id === "not-now")?.effect;
    expect(notNow).toMatchObject({ kind: "host", op: "decline-project-change" });
    expect(() => service.decline(notNow?.kind === "host" ? notNow.arg : undefined)).not.toThrow();
    expect(tasks.policiesOf(tasks.get(held.id))?.delivery.value).toBe("local-only");
    expect(await service.prepareTask(held.id, tasks, false)).toBeUndefined();
    expect(world.notes.at(-1)).toContain("1 task");
    expect(world.create).not.toHaveBeenCalled();
    const later = seedTask(tasks, {
      id: "later-start",
      title: "Update another example",
      repoId: world.repo.id,
      status: "queued",
      shape: { kind: "fix" },
    });
    expect(await service.prepareTask(later.id, tasks, false)).toContain(
      "contribution card needs the captain's choice",
    );
  });
});
