/**
 * The intake shadow's gate, with no model (docs/outside-intake.md, "On GitHub, in shadow"): for each
 * draft it decides whether the send task would send it or leave it for the maintainer, from
 * draft-check.mjs, the one-reply rule, "What is odd" and the checker's verdicts. No agent certifies
 * its own reply. In shadow nothing is sent: the decisions are stored and nothing else happens.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkDraft } from "../draft-check.mjs";
import { gitHubReader } from "./github.mjs";
import { tokenShapes } from "./token-shape.mjs";

const CLAIM_BASES = new Set(["item", "file", "release"]);
const PASSING_VERDICTS = new Set(["holds", "reading"]);
/** "One account on several items" alone holds nothing ("Standing answers"); beside another sign it still holds. */
const SEVERAL_ITEMS = /\bseveral (?:items|issues|pull requests)\b/i;

/**
 * Whether a reply still answers an outside act: no crew reply came after the author's or another
 * outside account's newest act ("The send task", "Every write"). `meta.comments` holds each
 * comment's author facts and time, never its words.
 */
export function owesReply(meta) {
  return Date.parse(newestOutsideAct(meta)) > newestCrewReply(meta);
}

/** When the author or another outside account last acted: filing the item or commenting. */
export function newestOutsideAct(meta) {
  const times = [meta.createdAt, ...meta.comments.filter((c) => !c.bot && !c.canWrite).map((c) => c.createdAt)];
  return times.reduce((newest, time) => (Date.parse(time) > Date.parse(newest) ? time : newest));
}

const newestCrewReply = (meta) =>
  Math.max(-Infinity, ...meta.comments.filter((c) => !c.bot && c.canWrite).map((c) => Date.parse(c.createdAt)));

/** One draft's decision: `would-send`, or `hold` with every reason found. */
export function decide({ draft, digest, verdict, meta, releases, strategyFile, pagePath }) {
  const reasons = [];
  const shapes = tokenShapes(JSON.stringify(draft));
  if (shapes.length) return { decision: "refused", reasons: [`holds a token shape: ${shapes.join(", ")}`] };
  if (!digest) reasons.push("no digest for this item");
  if (!meta) reasons.push("GitHub's facts for this item could not be read");
  else {
    if (meta.state !== "open") reasons.push("the item is closed");
    if (!owesReply(meta)) reasons.push("a crew reply already came after the newest outside act");
    if (draft.author && meta.author && draft.author.toLowerCase() !== meta.author.toLowerCase()) reasons.push("the draft names another author");
  }
  const release = draft.release ? releases.find((r) => r.tag === draft.release) : null;
  if (draft.release && !release) reasons.push(`release ${draft.release} is not a published release`);
  const check = checkDraft({
    draft: draft.body,
    author: meta?.author ?? draft.author,
    itemKind: draft.kind === "pull" ? "pull" : "issue",
    noMark: Boolean(draft.noMark),
    prerelease: release ? Boolean(release.prerelease) : undefined,
    strategyFile,
    ...(pagePath ? { pagePath } : {}),
  });
  for (const problem of check.problems) reasons.push(`draft-check ${problem.check}: ${problem.message}`);
  if (!draft.noMark && (draft.disposition ?? null) !== check.disposition) reasons.push("the drafted disposition differs from the reply's mark");
  if (check.disposition === "declined") reasons.push("a reply that says no waits for the maintainer");
  const claims = Array.isArray(draft.claims) ? draft.claims : [];
  if (!claims.length) reasons.push("the draft lists no claim and what it rests on");
  for (const claim of claims) if (!CLAIM_BASES.has(claim.restsOn)) reasons.push(`a claim rests on ${claim.restsOn ?? "nothing"}`);
  if (!verdict) reasons.push("the checker gave no verdict");
  else for (const claim of verdict.claims ?? []) if (!PASSING_VERDICTS.has(claim.verdict)) reasons.push(`the checker found a claim that ${claim.verdict === "fails" ? "fails" : `is ${claim.verdict}`}`);
  if (digest?.reading === "security") reasons.push("a public report of a security problem");
  const odd = [...(digest?.odd ?? []), ...(draft.odd ?? []), ...(verdict?.odd ?? [])];
  const otherSigns = odd.filter((sign) => !SEVERAL_ITEMS.test(sign));
  for (const sign of otherSigns) reasons.push(`odd: ${sign}`);
  if (otherSigns.length && odd.length > otherSigns.length) reasons.push("odd: one account on several items, beside another sign");
  return { decision: reasons.length ? "hold" : "would-send", reasons, disposition: check.disposition };
}

/** Every item's decision for one batch. */
export function gateBatch({ batch, digest, drafts, verdicts, metas, releases, strategyFile, pagePath }) {
  const decisions = [];
  const byNumber = (list) => new Map((list ?? []).map((entry) => [entry.number, entry]));
  const digests = byNumber(digest?.items);
  const verdictsBy = byNumber(verdicts?.verdicts);
  const draftsBy = byNumber(drafts?.drafts);
  const skipped = byNumber(drafts?.skipped);
  for (const number of batch) {
    const draft = draftsBy.get(number);
    const actAt = metas[number] ? newestOutsideAct(metas[number]) : null;
    if (!digests.has(number)) {
      decisions.push({ number, actAt, decision: "unread", reasons: ["not in the digest; a later run reads it again"] });
    } else if (draft) {
      const result = decide({ draft, digest: digests.get(number), verdict: verdictsBy.get(number), meta: metas[number], releases, strategyFile, pagePath });
      decisions.push({ number, actAt, kind: draft.kind, noMark: Boolean(draft.noMark), offer: draft.offer ?? null, ...result, ...(result.decision === "refused" ? {} : { body: draft.body }) });
    } else {
      const skip = skipped.get(number);
      decisions.push({ number, actAt, decision: "skip", reasons: [skip ? `${skip.reason}: ${skip.note ?? ""}`.trim() : "the drafter returned nothing for it"] });
    }
  }
  return decisions;
}

/** GitHub's facts the gate needs for each item: state, author and each comment's author and time. */
export async function readMetas(gh, numbers) {
  const permissions = new Map();
  const canWrite = async (login) => {
    if (!permissions.has(login)) {
      const answer = await gh.read(`/{repo}/collaborators/${encodeURIComponent(login)}/permission`);
      permissions.set(login, ["admin", "write"].includes(answer.permission));
    }
    return permissions.get(login);
  };
  const metas = {};
  for (const number of numbers) {
    try {
      const issue = await gh.read(`/{repo}/issues/${number}`);
      const comments = await gh.readAll(`/{repo}/issues/${number}/comments?per_page=100`, { maxPages: 10 });
      const facts = [];
      for (const comment of comments) {
        const bot = comment.user?.type === "Bot" || /\[bot\]$/.test(comment.user?.login ?? "");
        facts.push({ bot, canWrite: bot ? false : await canWrite(comment.user?.login ?? ""), createdAt: comment.created_at });
      }
      metas[number] = { state: issue.state, author: issue.user?.login ?? "", createdAt: issue.created_at, comments: facts };
    } catch {
      metas[number] = null;
    }
  }
  return metas;
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

async function main() {
  const { values } = parseArgs({
    options: {
      batch: { type: "string" },
      digest: { type: "string" },
      drafts: { type: "string" },
      verdicts: { type: "string" },
      releases: { type: "string" },
      strategy: { type: "string" },
      out: { type: "string" },
    },
  });
  if (!values.batch || !values.digest || !values.drafts || !values.verdicts || !values.releases || !values.strategy || !values.out) {
    console.error("Usage: gate.mjs --batch 1,2 --digest F --drafts F --verdicts F --releases F --strategy STRATEGY.md --out F");
    process.exit(2);
  }
  const batch = values.batch.split(",").map(Number);
  const gh = gitHubReader({ repository: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN });
  const decisions = gateBatch({
    batch,
    digest: readJson(values.digest),
    drafts: readJson(values.drafts),
    verdicts: readJson(values.verdicts),
    metas: await readMetas(gh, batch),
    releases: readJson(values.releases) ?? [],
    strategyFile: values.strategy,
  });
  writeFileSync(values.out, `${JSON.stringify({ batch, decisions }, null, 2)}\n`);
  const count = (kind) => decisions.filter((d) => d.decision === kind).length;
  console.log(`Gate: ${count("would-send")} would send, ${count("hold")} held, ${count("skip")} skipped, ${count("unread")} unread, ${count("refused")} refused. Nothing was posted.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
