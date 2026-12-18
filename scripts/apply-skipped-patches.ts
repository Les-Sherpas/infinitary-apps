// pnpm can install a patched package without its patch, and says nothing.
// An install over an earlier one - a working copy after a pull, a reused
// worktree - links only what changed since then, and pnpm 11 patches only the
// changed packages it reaches from the project's own changed dependencies.
// A new patch on a package the project reaches through an unchanged one, as
// it reaches playwright-core through @playwright/test and playwright, gets a
// new folder holding the package as published, never patched. Playwright's
// test runner then lacked the load clock its own patch reads from
// playwright-core, and every local Playwright test ended at once as passed,
// its body never run. A fresh install patches every package, so CI and
// releases never meet it, and a later install never mends it: pnpm reads the
// folder as installed.
//
// This runs in the project's own postinstall, after every install that links
// anything, and checks each package pnpm-workspace.yaml patches in each
// folder the install links it from: a folder already patched passes, a
// folder pnpm left as published gets its patch now, and a patch that fits
// neither fails the install, as pnpm fails on a patch it cannot apply.
// Folders an earlier install used and this one does not are left alone.

import { spawnSync } from "node:child_process";
import {
  type Dirent,
  existsSync,
  globSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** One `patchedDependencies` entry: the package, its exact version and the patch file's path. */
export type PatchedDependency = { name: string; version: string; patch: string };

/**
 * pnpm-workspace.yaml's `patchedDependencies`, in the form `pnpm patch-commit`
 * writes: one `name@version: path` line each. Any other form fails, since a
 * version this check cannot match would leave its package unchecked.
 */
export function patchedDependencies(root: string): PatchedDependency[] {
  const lines = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8").split(/\r?\n/);
  const start = lines.indexOf("patchedDependencies:");
  if (start < 0) return [];
  const found: PatchedDependency[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (!/^\s/.test(line)) break;
    const entry = /^\s+(['"]?)(.+)@(\d[^@'"\s]*)\1:\s*(['"]?)([^'"]+?)\4\s*(#.*)?$/.exec(line);
    if (!entry?.[2] || !entry[3] || !entry[5]) {
      throw new Error(
        `pnpm-workspace.yaml: this check reads a patchedDependencies entry only as name@version: path, not: ${line.trim()}`,
      );
    }
    found.push({ name: entry[2], version: entry[3], patch: resolve(root, entry[5]) });
  }
  return found;
}

/**
 * The project's importers as pnpm-workspace.yaml's `packages` names them:
 * the project's own folder and each folder a pattern there matches.
 */
function importers(root: string): string[] {
  const lines = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8").split(/\r?\n/);
  const start = lines.indexOf("packages:");
  const patterns: string[] = [];
  for (const line of start < 0 ? [] : lines.slice(start + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    const item = /^\s+-\s+(['"]?)(.+?)\1\s*(#.*)?$/.exec(line);
    if (!item?.[2]) break;
    patterns.push(item[2]);
  }
  const matches = (pattern: string) => globSync(pattern, { cwd: root });
  const excluded = new Set(patterns.filter((p) => p.startsWith("!")).flatMap((p) => matches(p.slice(1))));
  const folders = new Set([root]);
  for (const pattern of patterns.filter((p) => !p.startsWith("!"))) {
    for (const match of matches(pattern)) if (!excluded.has(match)) folders.add(resolve(root, match));
  }
  return [...folders];
}

/** Each link in a node_modules folder, those in its @scope folders included, that leads somewhere. */
function links(folder: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    // A link that leads nowhere is scripts/check-installed-packages.ts's to report, before this runs.
    if (entry.isSymbolicLink()) return existsSync(path) ? [path] : [];
    return entry.isDirectory() && entry.name.startsWith("@") ? links(path) : [];
  });
}

/**
 * The folders of pnpm's store this install uses: where the importers' links
 * and pnpm's lifted ones lead, then where each such folder's own links lead.
 * pnpm keeps the folders an earlier install used and this one does not for a
 * while (its modules-cache-max-age, a week), still linked among themselves.
 * A package that names a patched one as a peer, as @vitest/browser-playwright
 * names playwright, gets a new folder when the patch changes, and its earlier
 * folder still links the earlier patch's copy, which the changed patch
 * neither fits nor came off.
 */
function usedStoreFolders(root: string, projects: readonly string[]): string[] {
  const store = join(root, "node_modules", ".pnpm");
  if (!existsSync(store)) return [];
  const storeTarget = realpathSync(store);
  const used = new Set<string>();
  const pending = [...projects.map((folder) => join(folder, "node_modules")), join(store, "node_modules")];
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    for (const link of links(folder)) {
      const target = relative(storeTarget, realpathSync(link));
      const entry = target.split(sep)[0];
      if (!entry || entry === ".." || isAbsolute(target) || used.has(entry)) continue;
      used.add(entry);
      pending.push(join(store, entry, "node_modules"));
    }
  }
  return [...used].map((entry) => join(store, entry));
}

/**
 * Each folder the install links `name` from: where the importers' own links,
 * pnpm's lifted one and each used package's link to it lead.
 */
function linkedFolders(
  root: string,
  name: string,
  projects: readonly string[],
  used: readonly string[],
): string[] {
  const links = [
    ...projects.map((folder) => join(folder, "node_modules", name)),
    join(root, "node_modules", ".pnpm", "node_modules", name),
    ...used.map((folder) => join(folder, "node_modules", name)),
  ];
  const folders = new Set<string>();
  for (const link of links) {
    // A link that leads nowhere is scripts/check-installed-packages.ts's to report, before this runs.
    if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() && existsSync(link)) {
      folders.add(realpathSync(link));
    }
  }
  return [...folders];
}

function gitApply(folder: string, patch: string, args: string[]) {
  return spawnSync("git", ["apply", "--whitespace=nowarn", ...args, patch], {
    cwd: folder,
    encoding: "utf8",
    // Kept from finding the project's own repository, git reads the patch's
    // paths from this folder, as pnpm does. Inside the repository it reads
    // them from its top and skips each one as outside this folder, which
    // passes every check without reading a file.
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(folder) },
  });
}

/** One package folder: already patched, patched now, or a patch that fits neither way, with git's words. */
export type PatchOutcome =
  | { folder: string; dependency: PatchedDependency; state: "patched" | "applied" }
  | { folder: string; dependency: PatchedDependency; state: "unfit"; reason: string };

export function applySkippedPatches(root: string): PatchOutcome[] {
  const outcomes: PatchOutcome[] = [];
  const projects = importers(root);
  const used = usedStoreFolders(root, projects);
  for (const dependency of patchedDependencies(root)) {
    for (const folder of linkedFolders(root, dependency.name, projects, used)) {
      const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as {
        version?: string;
      };
      if (manifest.version !== dependency.version) continue;
      // Applied already exactly when it comes off again.
      if (gitApply(folder, dependency.patch, ["--check", "--reverse"]).status === 0) {
        outcomes.push({ folder, dependency, state: "patched" });
        continue;
      }
      // git writes each patched file anew, never through a hard link into pnpm's store.
      const applied = gitApply(folder, dependency.patch, []);
      outcomes.push(
        applied.status === 0
          ? { folder, dependency, state: "applied" }
          : {
              folder,
              dependency,
              state: "unfit",
              reason: (applied.stderr || applied.error?.message || "").trim(),
            },
      );
    }
  }
  return outcomes;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  let unfit = 0;
  for (const outcome of applySkippedPatches(root)) {
    const { name, version, patch } = outcome.dependency;
    const where = relative(root, outcome.folder);
    if (outcome.state === "applied") {
      console.log(
        `pnpm installed ${name}@${version} without ${relative(root, patch)}; applied it now in ${where}.`,
      );
    } else if (outcome.state === "unfit") {
      unfit++;
      console.error(
        `${relative(root, patch)} neither applies to nor is applied in ${where}:\n${outcome.reason}`,
      );
    }
  }
  if (unfit > 0) process.exit(1);
}
