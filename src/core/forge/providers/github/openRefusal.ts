import type { ForgeApiResponse } from "../../api";
import type { OpenRefusalFacts } from "../../forge";

/** The GitHub answers to opening a pull request that a held fact can explain (#1989). */
export const EXPLAINED_OPEN_REFUSALS = [403, 404, 422];

/**
 * What GitHub holds after it refused to open a pull request: whether the
 * branch is where the pull request reads it, whether the sign-in can push to
 * the project, and when it cannot, its open pull requests there. GitHub caps
 * open pull requests for accounts without write access in a repository that
 * sets the limit, answers a refused open without naming it, and lets only
 * admins read the limit itself, so the count is the fact a reader can act
 * on. Undefined when a reading did not answer: unknown, never "not there".
 */
export async function readOpenRefusalFacts(reads: {
  /** The branch's ref where the pull request reads it, as GitHub answers it. */
  branchRef: () => Promise<ForgeApiResponse>;
  read: (path: string) => Promise<unknown>;
  viewerLogin: () => Promise<string>;
  /** `/repos/<owner>/<name>` of the project the pull request goes into. */
  repoPath: string;
}): Promise<OpenRefusalFacts | undefined> {
  const ref = await reads.branchRef();
  if (ref.status === 404) return { branchThere: false };
  if (ref.status !== 200) return undefined;
  const repo = (await reads.read(reads.repoPath)) as {
    full_name?: string;
    permissions?: { push?: boolean };
  } | null;
  const push = repo?.permissions?.push;
  if (typeof push !== "boolean") return { branchThere: true };
  if (push) return { branchThere: true, canPush: true };
  const login = await reads.viewerLogin();
  const project = repo?.full_name;
  if (!login || !project) return { branchThere: true, canPush: false };
  // Search answers a total, so one short read counts every open pull request however many.
  const count = async (qualifiers: string) => {
    const q = encodeURIComponent(`repo:${project} is:pr is:open author:${login}${qualifiers}`);
    const answer = (await reads.read(`/search/issues?q=${q}&per_page=1`)) as {
      total_count?: number;
    } | null;
    if (typeof answer?.total_count !== "number") throw new Error("GitHub gave no count");
    return answer.total_count;
  };
  const [pulls, drafts] = await Promise.all([count(""), count(" draft:true")]);
  return { branchThere: true, canPush: false, open: { login, project, pulls, drafts } };
}
