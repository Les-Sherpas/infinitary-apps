import type { LiveValidation, ValidationReview } from "@shared/liveValidation";

/**
 * The once name of the fix handoff one findings verdict sent its builder,
 * named by when that verdict was recorded so each verdict's handoff is told
 * apart at one version (`repeatedFixes`).
 */
export function fixOnce(reviewId: string, head: string, revision: number, at: number): string {
  return `review-fix:${reviewId}:${head}:${revision}:${at}`;
}

/** The findings a review hands the builder as fixes: auto-fix, above info. */
export function fixFindingIds(review: Pick<ValidationReview, "findings">): string[] {
  return (review.findings ?? [])
    .filter((finding) => finding.action === "auto-fix" && finding.severity !== "info")
    .map((finding) => finding.id);
}

/**
 * The auto-fix finding ids of a reviewer's new typed review that already
 * went to the builder as fixes at the version this review reads (#2120):
 * the same commit, evidence revision and validation state, since the
 * captain's last answer on the reviewer's own card. A sent fix counts only
 * when its verdict's fix handoff was delivered (`sent`), so a verdict whose
 * fixes never left, such as one the reviewer handed the first mate, keeps
 * its ids free (docs/delivery-rigor.md, "The review", step 5).
 */
export function repeatedFixes(input: {
  validation: LiveValidation | undefined;
  reviewer: string;
  head: string;
  revision: number;
  stateRevision: number;
  review: Pick<ValidationReview, "findings">;
  /** When the captain last answered the reviewer's own card, if ever. */
  answeredAt: number | undefined;
  sent(once: string): boolean;
}): string[] {
  const asked = fixFindingIds(input.review);
  if (!asked.length || !input.validation) return [];
  const sent = new Set(
    input.validation.reviews
      .filter(
        (entry) =>
          entry.reviewer === input.reviewer &&
          entry.head === input.head &&
          entry.revision === input.revision &&
          (entry.stateRevision ?? 0) === input.stateRevision &&
          entry.at > (input.answeredAt ?? Number.NEGATIVE_INFINITY) &&
          input.sent(fixOnce(input.reviewer, entry.head, entry.revision, entry.at)),
      )
      .flatMap(fixFindingIds),
  );
  return [...new Set(asked.filter((id) => sent.has(id)))];
}
