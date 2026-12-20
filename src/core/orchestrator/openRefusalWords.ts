import { appTool } from "../axi/appToolWords";
import type { OpenRefusalFacts } from "../forge";

/** A host's message as one sentence, so the words after it never read "..". */
export function asSentence(message: string): string {
  const trimmed = message.trimEnd();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * open_change's words when the sign-in cannot write to the project and
 * already has open pull requests there (#1989): GitHub may be holding it at
 * a repository's open pull request limit, which its refusal never names and
 * only admins can read, so the words give the count and the ways out.
 * Undefined when the host read no such fact.
 */
export function openLimitWords(
  place: string,
  message: string,
  facts: OpenRefusalFacts | undefined,
): string | undefined {
  const open = facts?.open;
  if (!facts?.branchThere || facts.canPush !== false || !open || open.pulls === 0) return undefined;
  // i18n-exempt: open_change's answer, served to a crewmate, never shown to a person
  const pulls = `${open.pulls} open pull request${open.pulls === 1 ? "" : "s"}`;
  // i18n-exempt: open_change's answer, served to a crewmate, never shown to a person
  const drafts = `${open.drafts} ${open.drafts === 1 ? "is a draft" : "are drafts"}`;
  // i18n-exempt: open_change's answer, served to a crewmate, never shown to a person
  return [
    `${place} refused to open the change: ${asSentence(message)}`,
    `This sign-in (${open.login}) cannot write to ${open.project} and has ${pulls} there (${drafts}).`,
    `${place} can limit how many open pull requests an account without write access may have in a repository, and only its admins can read that limit.`,
    `If that limit is the cause, another opens once one of them is closed or merged, once one becomes a draft where the repository does not count drafts, or once a maintainer exempts this account from the limit; then call ${appTool("open_change")} again.`,
    "Otherwise report this as a blocker.",
  ].join(" ");
}

/**
 * open_change's words for a refused open: push advice only when the host
 * does not have the branch, or did not say (#1989).
 */
export function refusedOpenWords(
  place: string,
  message: string,
  facts: OpenRefusalFacts | undefined,
): string {
  // i18n-exempt: open_change's answer, served to a crewmate, never shown to a person
  const refused = `${place} refused to open the change: ${asSentence(message)}`;
  if (facts?.branchThere)
    // i18n-exempt: open_change's answer, served to a crewmate, never shown to a person
    return `${refused} Your branch is already on ${place}, so pushing it again will not change this answer. Act on what ${place} said, or report this as a blocker.`;
  // i18n-exempt: open_change's answer, served to a crewmate, never shown to a person
  return `${refused} Push your branch first (git push)${facts ? "" : " if you have not"}, then call ${appTool("open_change")} again.`;
}
