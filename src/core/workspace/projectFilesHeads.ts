import { git } from "./git";
import type { DispatchBase } from "./workspaceService";

/** The branches a default branch falls back to, whose refs every listing holds. */
const FALLBACK_NAMES: readonly string[] = ["main", "master"];
const ORIGIN = "refs/remotes/origin/";

/**
 * Lists, in one git, the refs a project's default-branch head is read from
 * without a fetch (`WorkspaceService.dispatchBase` with the host default):
 * origin's `HEAD`, and `main`, `master` and `name` here and at origin. A line
 * holds a ref, its commit and the ref a symbolic one names; a missing ref,
 * or a symbolic one naming nothing, has no line.
 */
export function defaultBranchRefs(repoDir: string, name?: string): Promise<string> {
  const names = new Set([...FALLBACK_NAMES, ...(name ? [name] : [])]);
  return git(repoDir, [
    "for-each-ref",
    "--format=%(refname) %(objectname) %(symref)",
    `${ORIGIN}HEAD`,
    ...[...names].flatMap((each) => [`refs/heads/${each}`, `${ORIGIN}${each}`]),
  ]);
}

/**
 * The branch `defaultBranchName` picks when a listing alone decides it:
 * origin's declared default, else `main` or `master` where either is.
 * Undefined when the checked-out branch decides, which no listing holds.
 */
function listedName(refs: string): string | undefined {
  const lines = refs.split("\n").map((line) => line.split(" "));
  const declared = lines.find(([ref]) => ref === `${ORIGIN}HEAD`)?.[2];
  if (declared?.startsWith(ORIGIN)) return declared.slice(ORIGIN.length);
  return FALLBACK_NAMES.find((name) =>
    lines.some(([ref]) => ref === `refs/heads/${name}` || ref === `${ORIGIN}${name}`),
  );
}

type Kept = {
  sha: string;
  /** The branch the read named, whose refs the next listing holds. */
  name?: string;
  /** The listing taken just before the read, kept only when it holds everything the read used. */
  refs?: string;
};

/**
 * The commit a project's own `.infinitary` files are read at
 * (`WorkspaceService.projectFilesHead`). A full read takes five to eight
 * gits, and the project-files look asks it of every project each minute; on
 * Linux each git start holds the main thread 10 to 20 ms, and a crewmate
 * start's gits waited behind 150 a minute for 30 projects (INF-15981). A
 * read that fetches nothing first lists the refs the head depends on in one
 * git and answers the last head while that listing is unchanged.
 *
 * A head the checked-out branch decides is read in full each time, since no
 * listing holds `HEAD`. A change to the folder's remotes alone, such as a new
 * `origin` or push address with no ref moving, is read at the next read that
 * fetches first or finds a ref moved.
 */
export class ProjectFilesHeads {
  private readonly kept = new Map<string, Kept>();

  constructor(private readonly read: (repoDir: string, fetch: boolean) => Promise<DispatchBase>) {}

  async head(repoDir: string, fetch: boolean): Promise<string> {
    // A fetch moves origin's refs, so the read after it lists them again.
    if (fetch) return (await this.read(repoDir, true)).sha;
    const kept = this.kept.get(repoDir);
    // Listed before the read, never after: a ref that moves between the two
    // then shows at the next look, where a later listing would vouch for an
    // earlier head.
    const refs = await defaultBranchRefs(repoDir, kept?.name);
    if (kept?.refs !== undefined && kept.refs === refs) return kept.sha;
    const base = await this.read(repoDir, false);
    // A local branch itself named `origin/...` parses wrong here, and then
    // never matches the listed name, so it is only read in full each time.
    const name = base.ref === "HEAD" ? undefined : base.ref.replace(/^origin\//, "");
    const listed =
      name !== undefined &&
      name === listedName(refs) &&
      (FALLBACK_NAMES.includes(name) || name === kept?.name);
    this.kept.set(repoDir, {
      sha: base.sha,
      ...(name === undefined ? {} : { name }),
      ...(listed ? { refs } : {}),
    });
    return base.sha;
  }
}
