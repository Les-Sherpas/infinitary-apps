import { lstatSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { forgeOf, type KnownForgeHost } from "@shared/forge";
import { changeRequestHost } from "@shared/forgeKinds";
import { git } from "./git";

export function cleanName(base: string): string {
  return base.replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "repo";
}

/** A folder itself, never a link to one: a fleet-root index link is not a project's folder. */
export function isRealFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Why a folder inside a git checkout, below its top, is refused as a project's folder. */
export function insideCheckoutRefusal(): Error {
  return new Error("Choose the git project's main folder, not a folder inside it.");
}

/** The remote a folder's own git repository names as origin; undefined inside another repository. */
export async function remoteOf(dir: string): Promise<string | undefined> {
  try {
    if (realPath(await git(dir, ["rev-parse", "--show-toplevel"])) !== realPath(dir))
      return undefined;
    return (await git(dir, ["config", "--get", "remote.origin.url"])) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Two addresses of one project: the same words, or the same project path on
 * the same host however it is reached - https or ssh, with or without .git -
 * folding case where the host does (`contributionOriginMatches`).
 */
export function sameProject(a: string, b: string, known: readonly KnownForgeHost[]): boolean {
  if (a.trim() === b.trim()) return true;
  const one = forgeOf(a, known);
  const other = forgeOf(b, known);
  if (!one.host || one.host !== other.host || !one.owner || !one.name) return false;
  const path = `${one.owner}/${one.name}`;
  const otherPath = `${other.owner}/${other.name}`;
  return changeRequestHost(one.kind)?.foldsNames
    ? path.toLowerCase() === otherPath.toLowerCase()
    : path === otherPath;
}

export function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

export function sameOrInside(path: string, parent: string): boolean {
  return path === parent || path.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/** "https://host/owner/repo.git" or "/local/path/repo" -> "repo". */
export function nameFromOrigin(origin: string): string {
  const tail = origin.replace(/\/+$/, "").split(/[/:]/).at(-1) ?? "repo";
  return tail.replace(/\.git$/, "");
}
