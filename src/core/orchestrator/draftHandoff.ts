import { randomUUID } from "node:crypto";
import { sameRequestLink } from "@shared/forge";
import { changeRequestHost, serverFactsAt } from "@shared/forgeKinds";
import { softHoldWords } from "@shared/holds";
import { formatList } from "@shared/i18n/format";
import { englishOf, type Said, said } from "@shared/i18n/said";
import { storyAtOrigin } from "@shared/presentationDestination";
import { reviewerHandle } from "@shared/pullReview";
import { deliveryForRecord, opensPullRequest } from "@shared/repos";
import { type ForgePull, ForgeWriteError, forgeLocationOf, requestLinkAtRepo } from "../forge";
import type { TaskDelivery, TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";
import type { ChangeContext } from "./changeContext";
import { publicationRepo } from "./publicationRepo";
import { mergesInOwnBatch, taskContributesUpstream } from "./workShape";

type Handoff = NonNullable<TaskDelivery["draftHandoff"]>;

function requestMatches(d: TaskDelivery, h: Pick<Handoff, "number" | "url">): boolean {
  return (
    !d.checkTarget &&
    d.reviewDraft?.number !== h.number &&
    d.validationReadiness?.number !== h.number &&
    d.prNumber === h.number &&
    sameRequestLink(d.prUrl, h.url)
  );
}

export function currentHandoff(d: TaskDelivery | null | undefined): Handoff | undefined {
  const h = d?.draftHandoff;
  return h && h.head === d.headSha && requestMatches(d, h) ? h : undefined;
}

/** Only the send is commit-bound. A sent request keeps its merge hold across pushes. */
export function mergeHandoff(
  d: TaskDelivery | null | undefined,
): Pick<Handoff, "round" | "number" | "draft"> | undefined {
  const h = d?.draftHandoff;
  if (!h) return undefined;
  const earlier = h.earlierSends?.find((s) => requestMatches(d, s));
  if (requestMatches(d, h) && (h.head === d.headSha || h.attempt || earlier)) return h;
  return earlier && { ...earlier, draft: false };
}

export function draftMergeHoldWords(): string {
  return `${englishOf(said("draftOnlyMergeHold"))} ${softHoldWords("draft-review-only", "firstmate")}`;
}

function earlierSends(h: Handoff | undefined): Handoff["earlierSends"] {
  if (!h) return undefined;
  const prior = h.earlierSends ?? [];
  const other = prior.filter((s) => s.number !== h.number || !sameRequestLink(s.url, h.url));
  return h.attempt || prior.length !== other.length
    ? [...other, { number: h.number, url: h.url, round: h.round }]
    : h.earlierSends;
}

/** Undefined for a normal offer, null for a send-only offer that can no longer act. */
export function offeredHandoff(
  record: TaskRecord | undefined,
  cardId: string,
  offerId: string | undefined,
): Handoff | null | undefined {
  const offers = record?.delivery?.completionOffers;
  const offer = offers?.find((o) => o.cardId === cardId && o.offerId === offerId);
  const h = currentHandoff(record?.delivery);
  const existing = h?.existingOffer;
  const carried =
    existing !== undefined && existing.cardId === cardId && existing.offerId === offerId;
  if (!offer || (!offer.sendRound && !carried)) return undefined;
  if (
    !record ||
    TaskService.isClosed(record) ||
    !h?.draft ||
    h.attempt ||
    (!carried && offer.sendRound !== h.round) ||
    offer.retired ||
    h.branch !== record.branch ||
    offer.destination?.repoId !== record.repoId ||
    offer.destination?.origin !== h.origin ||
    offer.destination.branch !== h.branch ||
    offer.prNumber !== h.number ||
    offer.headSha !== h.head
  )
    return null;
  return offers?.findLast(
    (o) =>
      o.prNumber === h.number &&
      o.destination?.origin === h.origin &&
      o.destination.branch === h.branch,
  ) === offer
    ? h
    : null;
}

function owns(context: ChangeContext, record: TaskRecord, pull: ForgePull): boolean {
  const d = record.delivery;
  const registered = record.repoId ? context.options.repos.get(record.repoId) : undefined;
  if (
    !registered ||
    !d ||
    TaskService.isClosed(record) ||
    d.checkTarget ||
    taskContributesUpstream(record, registered) ||
    mergesInOwnBatch(record, registered) ||
    !opensPullRequest(deliveryForRecord(record, registered.delivery, registered)) ||
    d.reviewDraft?.number === pull.number ||
    d.validationReadiness?.number === pull.number ||
    d.liveValidation?.permissions.some(
      (p) =>
        p.request.kind === "effect" &&
        p.request.prerequisitePublication &&
        p.request.publication?.branch === record.branch,
    ) ||
    pull.state !== "open" ||
    pull.merged ||
    !pull.branch ||
    pull.branch !== record.branch ||
    !pull.headRepo ||
    !pull.url
  )
    return false;
  const repo = publicationRepo(record, registered);
  const location = forgeLocationOf(repo);
  const fold = (s: string) => (changeRequestHost(location.kind)?.foldsNames ? s.toLowerCase() : s);
  const server = serverFactsAt(location.kind, location.host);
  const project = (owner: string, name: string) =>
    server?.projectPage(owner, name) ?? fold(`${owner}/${name}`);
  const split = pull.headRepo.lastIndexOf("/");
  if (
    !repo.origin ||
    !location.owner ||
    !location.name ||
    split < 1 ||
    project(pull.headRepo.slice(0, split), pull.headRepo.slice(split + 1)) !==
      project(location.owner, location.name) ||
    !requestLinkAtRepo(repo, pull.url)
  )
    return false;
  return atPublishedHead(context, record, pull, repo.origin);
}

/** Publication evidence predates handoff records when an earlier build published the story. */
export function atPublishedHead(
  context: ChangeContext,
  record: TaskRecord,
  pull: { branch?: string; number?: number; headSha: string; url?: string | null },
  origin: string,
): boolean {
  if (!pull.branch || pull.number === undefined || !pull.url) return false;
  const saved = record.delivery?.ownPublishedPull;
  if (
    saved &&
    saved.origin === origin &&
    saved.branch === pull.branch &&
    saved.number === pull.number &&
    saved.head === pull.headSha &&
    sameRequestLink(saved.url, pull.url)
  )
    return true;
  // Stories published before the handoff existed also identify their exact request and commit.
  const story = context.options.tasks.delivery.changePresentation(record.id, pull.branch);
  const published = story?.published;
  const revision = story?.revisions.find((r) => r.revision === published?.revision);
  return !!(
    revision &&
    !story?.forkNumber &&
    published?.state === "confirmed" &&
    published.number === pull.number &&
    published.head === pull.headSha &&
    storyAtOrigin(revision.destination, origin) &&
    sameRequestLink(record.delivery?.prUrl, pull.url)
  );
}

export function observeHandoff(context: ChangeContext, taskId: string, pull: ForgePull): void {
  const tasks = context.options.tasks;
  const record = tasks.get(taskId);
  if (!record || record.delivery?.checkTarget) return;
  const old = record.delivery?.draftHandoff;
  if (!old && pull.readiness !== "draft") return;
  const draft = pull.readiness === "draft" && owns(context, record, pull);
  const origin = context.approvedOrigin(taskId);
  if (!draft || !origin || !pull.branch || !pull.url) {
    if (
      old?.draft &&
      old.number === pull.number &&
      sameRequestLink(old.url, pull.url) &&
      (pull.headSha !== old.head || pull.readiness !== "draft")
    )
      tasks.delivery.recordChangeEvidence(taskId, { draftHandoff: { ...old, draft: false } });
    return;
  }
  const reviewers = { asks: pull.review?.asks, eligible: pull.review?.asksEligible };
  if (
    old?.draft &&
    old.origin === origin &&
    old.head === pull.headSha &&
    old.branch === pull.branch &&
    old.number === pull.number &&
    sameRequestLink(old.url, pull.url)
  ) {
    if (
      JSON.stringify(old.asks) !== JSON.stringify(reviewers.asks) ||
      old.eligible !== reviewers.eligible
    )
      tasks.delivery.recordChangeEvidence(taskId, { draftHandoff: { ...old, ...reviewers } });
    return;
  }
  const lastOffer = record.delivery?.completionOffers?.findLast(
    (o) =>
      o.prNumber === pull.number &&
      o.destination?.repoId === record.repoId &&
      o.destination?.origin === origin &&
      o.destination.branch === pull.branch,
  );
  tasks.delivery.recordChangeEvidence(taskId, {
    draftHandoff: {
      ...(lastOffer &&
      !lastOffer.sendRound &&
      !lastOffer.retired &&
      lastOffer.headSha === pull.headSha
        ? { existingOffer: { cardId: lastOffer.cardId, offerId: lastOffer.offerId } }
        : {}),
      origin,
      branch: pull.branch,
      number: pull.number,
      head: pull.headSha,
      url: pull.url,
      draft: true,
      round: randomUUID(),
      earlierSends: earlierSends(old),
      ...reviewers,
    },
  });
}

/** A readiness operation with no merge capability or approval writer. No durable worker retries it. */
export async function sendDraftOnly(
  context: ChangeContext,
  taskId: string,
  cardId: string,
  offerId: string,
  round: string,
): Promise<void> {
  const tasks = context.options.tasks;
  const current = () => {
    const h = offeredHandoff(tasks.get(taskId), cardId, offerId);
    return h?.round === round && h.origin === context.approvedOrigin(taskId) ? h : undefined;
  };
  const located = context.locate(taskId);
  const h = current();
  let fact: Said = said("draftOnlyNotSent");
  let sent = false;
  try {
    if (!h || "said" in located || !located.forge.pull || !located.forge.markReady) return;
    const { forge } = located;
    const change = await forge.changeFor(h.branch, { number: h.number });
    const pull = await located.forge.pull(h.number);
    if (
      pull.number === h.number &&
      sameRequestLink(pull.url, h.url) &&
      (pull.headSha !== h.head || pull.readiness !== "draft")
    ) {
      if (current()) observeHandoff(context, taskId, pull);
      return;
    }
    if (
      !change ||
      change.number !== h.number ||
      change.headSha !== h.head ||
      change.branch !== h.branch ||
      !sameRequestLink(change.url, h.url) ||
      !sameRequestLink(pull.url, h.url) ||
      pull.number !== h.number ||
      !owns(context, located.record, pull) ||
      !current()
    )
      return;
    await located.forge.markReady(change, () => {
      const fresh = current();
      const record = tasks.get(taskId);
      if (!record || !fresh || !owns(context, record, pull) || sent)
        throw new Error("The draft offer changed.");
      tasks.delivery.recordChangeEvidence(taskId, {
        draftHandoff: { ...fresh, attempt: { offer: offerId, confirmed: false } },
      });
      sent = true;
    });
  } catch (caught) {
    if (caught instanceof ForgeWriteError && caught.outcome === "failed") {
      // Keep the typed cause, not a raw server message that could include private details.
      fact = said(
        (
          {
            permission: "draftOnlyDenied",
            "sign-in": "draftOnlySignIn",
            "not-found": "draftOnlyMissing",
            refused: "draftOnlyRefused",
            unsupported: "draftOnlyUnsupported",
            transient: "draftOnlyUnavailable",
          } as const
        )[caught.failure],
      );
      const kept = tasks.get(taskId)?.delivery?.draftHandoff;
      if (sent && kept?.round === round && kept.attempt?.offer === offerId) {
        // Only a fresh press may try again, even if the old gesture arrives twice.
        tasks.delivery.recordChangeEvidence(taskId, {
          draftHandoff: {
            ...kept,
            round: randomUUID(),
            existingOffer: undefined,
            attempt: undefined,
          },
        });
      }
      sent = false;
    }
    // A lost response can still mean the reviewers were notified. Read, never replay.
  } finally {
    if (sent && h && !("said" in located)) {
      const after = await located.forge
        .pull?.(h.number, { recipients: true })
        .catch(() => undefined);
      const same =
        after?.number === h.number &&
        sameRequestLink(after.url, h.url) &&
        after.branch === h.branch;
      fact = said("draftOnlyUnknown");
      if (same && after.headSha !== h.head) fact = said("draftOnlyMoved");
      else if (
        same &&
        after.state === "open" &&
        !after.merged &&
        after.readiness !== "draft" &&
        owns(context, located.record, after)
      ) {
        const change = located.forge.label({
          branch: h.branch,
          number: h.number,
          url: h.url,
          headSha: h.head,
        });
        const place = located.forge.place ?? "";
        const who = (after.requestedReviewers ?? after.review?.waitsOn)?.map(reviewerHandle);
        fact = who?.length
          ? said("mergeSentForReview", { change, place, who: formatList([...new Set(who)]) })
          : said("mergeSentForReviewUnnamed", { change, place });
        const kept = tasks.get(taskId)?.delivery?.draftHandoff;
        if (kept?.round === round && kept.attempt?.offer === offerId)
          tasks.delivery.recordChangeEvidence(taskId, {
            draftHandoff: { ...kept, draft: false, attempt: { offer: offerId, confirmed: true } },
          });
      }
    }
    tasks.note(taskId, englishOf(fact), {
      news: true,
      feed: true,
      actor: "host",
      data: { feedLine: true, said: fact },
    });
  }
}
