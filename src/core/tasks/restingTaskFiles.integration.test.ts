import { execFileSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "../helper/placedTasks";
import { hostEnv } from "../hostEnv";
import { appPathsFor } from "../paths";
import { openInMemoryDatabase } from "../storage/db";
import { git } from "../workspace/git";
import { unsharedBytes } from "../workspace/macFiles";
import { cleanFiles, shareFiles } from "../workspace/sharedFiles";
import { WorkspaceService } from "../workspace/workspaceService";
import { homeRestingTasks } from "./homeTaskFiles";
import {
  REST_MS,
  RESTING_PASS_MS,
  type RestingTask,
  RestingTaskFiles,
  type RestingTaskFilesOptions,
} from "./restingTaskFiles";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const KIB = 1024;

/** The file written out again, as a branch switch or a second checkout writes it. */
function rewrite(file: string): void {
  const bytes = readFileSync(file);
  writeFileSync(file, bytes);
}

/** What someone reading or listing the file sees. */
function seen(file: string) {
  const { mode, mtimeMs, size } = lstatSync(file);
  return { mode, mtimeMs, size, bytes: readFileSync(file).toString("base64") };
}

const TAG = "Signature: 8a477f597d28d172789f06886806bc55\n# made by a build tool\n";
const NOW = 1_800_000_000_000;

function write(file: string, text = "x"): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** A tool's cache at `dir`: its mark and one built file. */
function cache(dir: string, tag = TAG): string {
  write(join(dir, "CACHEDIR.TAG"), tag);
  write(join(dir, "debug", "app.o"));
  return dir;
}

async function setup(options: Partial<RestingTaskFilesOptions> & { task?: Partial<RestingTask> }) {
  const root = realpathSync(scratchDir("infinitary-resting-"));
  const work = join(root, "worktrees", "task-1");
  const temp = join(root, "crewmates", "task-1", "temp");
  mkdirSync(temp, { recursive: true });
  mkdirSync(work, { recursive: true });
  await git(work, ["init", "--quiet", "--initial-branch", "main"]);
  write(join(work, ".gitignore"), "/target/\nnode_modules/\n");
  write(join(work, "src", "main.rs"), "fn main() {}\n");
  await git(work, ["add", "-A"]);
  await git(work, [
    ...["-c", "user.name=Test", "-c", "user.email=test@example.com"],
    ...["commit", "--quiet", "-m", "first"],
  ]);
  const trashDir = join(root, "trash");
  const { task, ...rest } = options;
  const record: RestingTask = { id: "task-1", work, temp, lastWorked: NOW - REST_MS, ...task };
  const files = new RestingTaskFiles({
    tasks: () => [record],
    working: () => false,
    cleanCheckout: async () => null,
    trashDir,
    deleteInBackground: (dir) => rmSync(dir, { recursive: true }),
    now: () => NOW,
    holders: async () => ({ status: "checked", holders: [] }),
    ...rest,
  });
  return { work, temp, trashDir, files, record };
}

describe("a resting task's marked caches", () => {
  it("clears what tools mark in the working copy and the temporary folder, and nothing else", async () => {
    const { work, temp, trashDir, files } = await setup({});
    const gone = [
      cache(join(work, "target")),
      cache(join(temp, "swift-build")),
      cache(join(temp, "before", ".build")),
    ];
    write(join(work, "node_modules", ".cache", "transform", "a.js"));
    gone.push(join(work, "node_modules", ".cache"));
    const kept = [
      write(join(work, "node_modules", "left-pad", "index.js")),
      write(join(work, "notes.txt"), "not committed\n"),
      write(join(temp, "results", "run.log")),
      write(join(temp, "build", "app.o")),
    ];
    writeFileSync(join(work, "src", "main.rs"), "fn main() { edited() }\n");

    await files.sweep();

    expect(gone.filter((dir) => existsSync(dir))).toEqual([]);
    expect(kept.filter((file) => !existsSync(file))).toEqual([]);
    expect(readFileSync(join(work, "src", "main.rs"), "utf8")).toContain("edited()");
    expect(readdirSync(trashDir)).toEqual([]);
  });

  it("keeps a marked folder that holds work", async () => {
    const { work, temp, files } = await setup({});
    // Git shows its files: nobody ignored them, so they may be someone's work.
    const shown = cache(join(work, "out"));
    // A tracked file sits in the ignored folder.
    const tracked = cache(join(work, "target"));
    await git(work, ["add", "--force", "target/debug/app.o"]);
    // A linked working copy sits in an ignored cache.
    const shared = join(work, "node_modules", ".cache");
    mkdirSync(shared, { recursive: true });
    await git(work, ["worktree", "add", "--quiet", "--detach", join(shared, "before"), "HEAD"]);
    // An installed Python environment, which nothing makes again by itself.
    const environment = cache(join(temp, ".venv"));
    write(join(environment, "pyvenv.cfg"));
    // The name alone, without the standard first line.
    const unsigned = cache(join(temp, "cache"), "a note of my own\n");

    await files.sweep();

    const dirs = [shown, tracked, shared, environment, unsigned];
    expect(dirs.filter((dir) => !existsSync(dir))).toEqual([]);
  });

  it("never follows a link out of the task's folders", async () => {
    const { temp, files } = await setup({});
    const outside = cache(join(dirname(dirname(dirname(temp))), "someone-elses"));
    symlinkSync(outside, join(temp, "linked"));
    await files.sweep();
    expect(existsSync(join(outside, "debug", "app.o"))).toBe(true);
  });
});

describe("when a task's files may be freed", () => {
  const holder = { pid: 7, started: "", name: "node" };
  it.each<[string, Parameters<typeof setup>[0]]>([
    ["worked less than two hours ago", { task: { lastWorked: NOW - REST_MS + 1 } }],
    ["has no record of when it worked", { task: { lastWorked: null } }],
    ["is working", { working: () => true }],
    [
      "has a program in its folders",
      { holders: async () => ({ status: "checked", holders: [holder] }) },
    ],
    ["cannot be checked for programs", { holders: async () => ({ status: "unreadable" }) }],
  ])("leaves a task that %s", async (_, options) => {
    const { temp, files } = await setup(options);
    const built = cache(join(temp, "swift-build"));
    await files.sweep();
    expect(existsSync(built)).toBe(true);
  });

  it("stops at the next cache when the task wakes", async () => {
    let asked = 0;
    // At rest when the pass starts and at its first cache, working from then on.
    const { temp, files } = await setup({ working: () => ++asked > 2 });
    cache(join(temp, "one"));
    cache(join(temp, "two"));
    await files.sweep();
    expect(readdirSync(temp)).toHaveLength(1);
  });

  it("goes on to the next task when one cannot be freed", async () => {
    const root = realpathSync(scratchDir("infinitary-resting-next-"));
    const temp = (id: string) => join(root, "crewmates", id, "temp");
    const built = ["first", "second"].map((id) => cache(join(temp(id), "swift-build")));
    const { files } = await setup({
      tasks: () =>
        ["first", "second"].map((id, index) => ({
          id,
          work: null,
          temp: temp(id),
          lastWorked: index,
        })),
      holders: async ([dir]) => {
        if (dir === temp("first")) throw new Error("the list of programs could not be read");
        return { status: "checked", holders: [] };
      },
    });
    await files.sweep();
    expect(built.map((dir) => existsSync(dir))).toEqual([true, false]);
  });

  it("reaches every task even when ten are always held", async () => {
    const root = realpathSync(scratchDir("infinitary-resting-held-"));
    const temp = (id: string) => join(root, "crewmates", id, "temp");
    const ids = [...Array.from({ length: 10 }, (_, index) => `held-${index}`), "free"];
    for (const id of ids) cache(join(temp(id), "swift-build"));
    let now = NOW;
    const { files } = await setup({
      tasks: () => ids.map((id, index) => ({ id, work: null, temp: temp(id), lastWorked: index })),
      holders: async ([dir]) => ({
        status: "checked",
        holders: dir === temp("free") ? [] : [holder],
      }),
      now: () => now,
    });
    const left = () => ids.filter((id) => existsSync(join(temp(id), "swift-build")));
    await files.sweep();
    expect(left()).toEqual(ids);
    now += RESTING_PASS_MS;
    await files.sweep();
    expect(left()).toEqual(ids.slice(0, 10));
  });

  it("looks again only once the task has worked since", async () => {
    const { temp, files, record } = await setup({});
    await files.sweep();
    const built = cache(join(temp, "swift-build"));
    await files.sweep();
    expect(existsSync(built)).toBe(true);
    record.lastWorked = NOW - REST_MS - 1;
    await files.sweep();
    expect(existsSync(built)).toBe(false);
  });
});

describe("which tasks a computer lists for the pass", () => {
  it("lists the home's open tasks by when each last worked, with only the copies the app made", () => {
    const paths = appPathsFor(scratchDir("infinitary-resting-home-"));
    let now = NOW;
    const tasks = new TaskService({ db: openInMemoryDatabase(), now: () => now, strict: true });
    const work = join(paths.worktreesDir, "copy");
    const own = scratchDir("infinitary-resting-own-folder-");
    seedTask(tasks, { id: "copy", title: "copy", status: "idle", worktreeDir: work });
    seedTask(tasks, { id: "in-place", title: "in place", status: "idle", worktreeDir: own });
    seedTask(tasks, { id: "closed", title: "closed", status: "cancelled" });
    const turn = (file: string) =>
      tasks.turns.setSessionFile("copy", join(paths.crewmatesDir, "copy", "sessions", file), {
        file: join(paths.crewmatesDir, "copy", "sessions", file),
        computer: "here",
        device_id: null,
        provider: null,
        model: null,
        account_id: null,
        began: "start",
      });
    turn("one.jsonl");
    now += 5_000;
    turn("two.jsonl");

    expect(homeRestingTasks(tasks, paths)).toEqual([
      { id: "copy", work, temp: join(paths.crewmatesDir, "copy", "temp"), lastWorked: NOW + 5_000 },
      {
        id: "in-place",
        work: null,
        temp: join(paths.crewmatesDir, "in-place", "temp"),
        lastWorked: null,
      },
    ]);
  });

  it("knows when a task here for another computer's home last worked", async () => {
    const root = scratchDir("infinitary-resting-placed-");
    const tasks = new PlacedTasks(join(root, "work"), join(root, "worktrees"));
    expect(await tasks.lastWorked("placed-1")).toBeNull();
    tasks.writeState("placed-1", { turn: 1, seq: 0, kept: 0, closed: false });
    utimesSync(join(tasks.folders("placed-1").root, "state.json"), NOW / 1000, NOW / 1000);
    expect(await tasks.lastWorked("placed-1")).toBe(NOW);
  });
});

// Clones and the clean checkout they come from exist on a Mac's APFS only.
describe.runIf(process.platform === "darwin")("a resting task's files on a Mac", () => {
  it("clears the folders Xcode's build system marks and keeps the test results beside them", async () => {
    const { temp, files } = await setup({});
    const results = write(join(temp, "derived", "Logs", "Test", "run.xcresult", "Info.plist"));
    const products = dirname(write(join(temp, "derived", "Build", "Products", "App.o")));
    execFileSync(
      "/usr/bin/xattr",
      ["-w", "com.apple.xcode.CreatedByBuildSystem", "true", products],
      { env: hostEnv() },
    );
    await files.sweep();
    expect([products, results].map((path) => existsSync(path))).toEqual([false, true]);
  });

  it("shares unchanged files with the clean checkout again and leaves edits as they are", async () => {
    const root = realpathSync(scratchDir("infinitary-resting-mac-"));
    const repo = join(root, "project");
    const names = ["model.bin", "voice.bin", "edited.bin"];
    mkdirSync(join(repo, "assets"), { recursive: true });
    await git(repo, ["init", "--quiet", "--initial-branch", "main"]);
    await git(repo, ["config", "user.name", "Test"]);
    await git(repo, ["config", "user.email", "test@example.com"]);
    for (const [index, name] of names.entries())
      writeFileSync(join(repo, "assets", name), Buffer.alloc(256 * KIB, index + 1));
    await git(repo, ["add", "-A"]);
    await git(repo, ["commit", "--quiet", "-m", "first"]);

    const paths = appPathsFor(join(root, "data"));
    const workspace = new WorkspaceService(paths, { pool: false });
    const { cwd: work } = await workspace.createTaskWorktree(
      "resting1",
      repo,
      undefined,
      undefined,
      "inf/resting",
    );
    const temp = join(paths.crewmatesDir, "resting1", "temp");
    mkdirSync(temp, { recursive: true });
    const second = join(temp, "before");
    await git(work, ["worktree", "add", "--quiet", "--detach", second, "HEAD"]);

    const model = join(work, "assets", "model.bin");
    rewrite(model);
    chmodSync(model, 0o755);
    utimesSync(model, 1_700_000_000, 1_700_000_000);
    rewrite(join(work, "assets", "voice.bin"));
    const edited = join(work, "assets", "edited.bin");
    writeFileSync(edited, Buffer.alloc(256 * KIB, 9));
    const copies = [model, join(work, "assets", "voice.bin")].concat(
      names.map((name) => join(second, "assets", name)),
    );
    const own = () => copies.map((file) => unsharedBytes(file));
    expect(own()).toEqual(copies.map(() => 256 * KIB));
    const before = [...copies, edited].map(seen);
    const status = await git(work, ["status", "--porcelain"]);

    const files = new RestingTaskFiles({
      tasks: () => [{ id: "resting1", work, temp, lastWorked: 0 }],
      working: () => false,
      cleanCheckout: (dir) => workspace.cleanCheckout(dir),
      trashDir: paths.worktreeTrashDir,
      deleteInBackground: (dir) => workspace.deleteInBackground(dir),
      now: () => REST_MS,
      holders: async () => ({ status: "checked", holders: [] }),
    });
    await files.sweep();

    expect(own()).toEqual(copies.map(() => 0));
    expect([...copies, edited].map(seen)).toEqual(before);
    expect(await git(work, ["status", "--porcelain"])).toBe(status);
    expect(await git(second, ["status", "--porcelain"])).toBe("");
    expect(readdirSync(paths.worktreeTrashDir)).toEqual([]);
  });

  /** Two files with a clean twin; `during` runs after the first was shared and before the second. */
  async function shareWhile(during: (first: string) => void) {
    const root = realpathSync(scratchDir("infinitary-sharing-"));
    const dirs = ["clean", "copy"].map((name) => join(root, name));
    for (const dir of dirs) {
      mkdirSync(dir);
      for (const name of ["a.bin", "b.bin"])
        writeFileSync(join(dir, name), Buffer.alloc(32 * KIB, 1));
    }
    const [clean = "", copy = ""] = dirs;
    const first = join(copy, readdirSync(copy)[0] ?? "");
    const open = openSync(first, "r+");
    let asked = 0;
    await shareFiles(copy, await cleanFiles(clean), {
      scratch: join(root, "scratch"),
      goOn: () => {
        if (++asked === 2) {
          writeSync(open, "written late", 0);
          during(first);
        }
        return true;
      },
    });
    closeSync(open);
    return { first, copy, clean };
  }

  it("puts back a file that a program with it open wrote to as it was shared", async () => {
    const { first, copy, clean } = await shareWhile(() => undefined);
    expect(readFileSync(first, "utf8").startsWith("written late")).toBe(true);
    expect(readdirSync(copy)).toHaveLength(2);
    expect(readFileSync(join(clean, "a.bin")).equals(Buffer.alloc(32 * KIB, 1))).toBe(true);
  });

  it("keeps both versions when the file at the path was written too", async () => {
    const { first, copy } = await shareWhile((file) => writeFileSync(file, "saved at the path"));
    expect(readFileSync(first, "utf8")).toBe("saved at the path");
    const other = readdirSync(dirname(first)).filter((name) => !["a.bin", "b.bin"].includes(name));
    expect(other).toHaveLength(1);
    expect(readFileSync(join(copy, other[0] ?? ""), "utf8").startsWith("written late")).toBe(true);
  });

  it("still puts the others back when one file's folder is gone", async () => {
    const root = realpathSync(scratchDir("infinitary-sharing-gone-"));
    const [clean, copy, scratch] = ["clean", "copy", "scratch"].map((name) => join(root, name)) as [
      string,
      string,
      string,
    ];
    for (const dir of [clean, copy])
      for (const name of ["one", "two", "three"])
        write(join(dir, name, `${name}.bin`), "x".repeat(32 * KIB));
    // In the order the pass meets them: the first two are shared when it asks a third time.
    const [first = "", second = ""] = readdirSync(copy).map((name) =>
      join(copy, name, `${name}.bin`),
    );
    const open = [first, second].map((file) => openSync(file, "r+"));
    let asked = 0;
    await shareFiles(copy, await cleanFiles(clean), {
      scratch,
      goOn: () => {
        if (++asked === 3) {
          for (const file of open) writeSync(file, "written late", 0);
          rmSync(dirname(first), { recursive: true });
        }
        return true;
      },
    });
    for (const file of open) closeSync(file);
    expect(readFileSync(second, "utf8").startsWith("written late")).toBe(true);
    const aside = readdirSync(scratch).map((name) => readFileSync(join(scratch, name), "utf8"));
    expect(aside.map((text) => text.slice(0, 12))).toEqual(["written late"]);
  });
});
