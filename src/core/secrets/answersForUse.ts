import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRETS_WORDS,
  type SecretDecisionNotKept,
  type SecretUseAnswer,
} from "@shared/secrets";
import { type SecretAllowsWhere, type SecretAsk, secretStillWaiting } from "./approvalCard";
import type { Authority, Rule } from "./authority";
import type { ProtectedSecrets } from "./protected";
import { SECRET_REQUEST_LIFETIME_MS, type SecretRequests } from "./requests";

/**
 * A use card's answers (docs/secrets.md, "Saved decisions"): Only this time,
 * Allow for this task and Allow for 10 minutes confirm the person for this
 * use; Always allow confirms the use and sets every secret it names to
 * Always allowed together; Not now
 * refuses this use and saves nothing. Each re-checks that the use still waits
 * and offers the card again when no confirmation was accepted. Only the allows
 * `offers.where` can carry out are offered.
 */
export function answersForUse(context: {
  owner: { protected: ProtectedSecrets; requests: SecretRequests };
  request: string;
  pending: { digest: string; expires: number };
  refs: readonly string[];
  ask: SecretAsk & { operation: string; operations?: readonly string[] };
  now: () => number;
  say: (message: string) => void;
  reoffer: (message: string | undefined) => Promise<void>;
  /** `always` false while the administrator's policy turns Always allowed off. */
  offers: { where: SecretAllowsWhere; short: boolean; forTask: boolean; always: boolean };
}): { label: string; run: () => Promise<void>; kind: SecretUseAnswer }[] {
  const { owner, request, refs, ask } = context;
  const digest = context.pending.digest;
  // A task's waiting use has no end of its own, so each confirmation takes the
  // window the use gives it now, never the one it gave when the card went up.
  const expires = () => owner.requests.pending(request)?.expires ?? context.pending.expires;
  const words = SECRET_APPROVAL_CARD_WORDS;
  const waiting = async (): Promise<boolean> => {
    if (!owner.requests.pending(request)) {
      context.say(words.gone);
      return false;
    }
    if ((await owner.protected.status()) !== "available") {
      const message = words.locked;
      context.say(message);
      await context.reoffer(message);
      return false;
    }
    if (!(await owner.requests.recheck(request))) {
      context.say(
        owner.requests.status(request)?.state === "invalidated" ? words.changed : words.gone,
      );
      return false;
    }
    return true;
  };
  const stillWaiting = async () => {
    if (owner.requests.status(request)?.state === "waiting") {
      const message = await secretStillWaiting(owner.protected);
      if (message) context.say(message);
      await context.reoffer(message);
    }
  };
  const confirm = async (kind: "once" | "short" | "task") => {
    if (!(await waiting())) return;
    const proof =
      kind === "short"
        ? await owner.protected.confirmShortRead(request, digest, expires(), words.confirmRead)
        : kind === "task"
          ? await owner.protected.confirmTaskUse(request, digest, expires(), words.confirmTask)
          : await owner.protected.confirmUse(request, digest, expires(), words.confirmOnce);
    if (proof) await owner.requests.approve(request, proof);
    await stillWaiting();
  };
  const always = async () => {
    if (!(await waiting())) return;
    const authority = owner.protected.authority();
    if (!authority || !ask.operation) return;
    const metadata = await owner.protected.metadata();
    // Every secret this use names is set to Always allowed; no decision for this
    // exact run is saved. Their Ask rules go, since the setting outranks them,
    // and a saved Never still refuses (docs/secrets.md, "Always allowed").
    const rules = authority.rules.filter(
      (rule) => !(rule.effect === "ask" && refs.includes(rule.secret)),
    );
    const proposal = owner.protected.proposeAuthority({
      rules: withoutKept(rules, metadata),
      devices: authority.devices,
      alwaysAllowed: allowedKept([...(authority.alwaysAllowed ?? []), ...refs], metadata),
    });
    if (!proposal) return;
    const proofs = await owner.protected.confirmUseAndAuthority(
      { request, digest, expires: expires() },
      { digest: proposal.digest, expires: context.now() + SECRET_REQUEST_LIFETIME_MS },
      words.confirmAlways,
    );
    if (!proofs) {
      await stillWaiting();
      return;
    }
    // The run first: the setting meets this run, and a saved decision that
    // meets a waiting use ends it. Save once the run has begun, while the confirmation is fresh,
    // never after a long run has ended.
    await owner.requests.approve(request, proofs.use, "launched");
    if (owner.requests.status(request)?.state === "waiting") {
      await stillWaiting();
      return;
    }
    context.say(await saveDecision(owner.protected, proposal.authority, proofs.authority));
  };
  const deny = async () => {
    await owner.requests.deny(request);
  };
  const { where, short, forTask, always: offersAlways } = context.offers;
  const allow = (label: string, run: () => Promise<void>, kind: SecretUseAnswer) =>
    [{ label, run, kind }] as const;
  const lasting = where === "here";
  // The footer draws the default last, so this reads Not now, the lasting
  // allow, Allow for this task, then Only this time (INF-7339's plan).
  return [
    ...(where === "nowhere" ? [] : allow(SECRETS_WORDS.once, () => confirm("once"), "allow-once")),
    { label: SECRETS_WORDS.deny, run: deny, kind: "deny" },
    ...(!lasting
      ? []
      : short
        ? allow(SECRETS_WORDS.short, () => confirm("short"), "allow-short")
        : offersAlways
          ? allow(SECRETS_WORDS.always, always, "allow-always")
          : []),
    // An approving device signs Allow for this task too, so it stays wherever
    // Only this time does: on a computer that cannot confirm the person it is
    // the one lasting allow (INF-10968's plan, part 3).
    ...(where !== "nowhere" && forTask
      ? allow(SECRETS_WORDS.task, () => confirm("task"), "allow-task")
      : []),
  ];
}

const NOT_KEPT: Record<
  Exclude<Awaited<ReturnType<ProtectedSecrets["saveAuthority"]>>, "stored">,
  SecretDecisionNotKept
> = { invalid: "changed", locked: "locked", unavailable: "unavailable", refused: "late" };

/**
 * Saves Always allow's decision once its run has begun, and says how that went
 * (docs/secrets.md, "Saved decisions"). The run already has its secrets, so
 * no answer here may say that no access was granted. A write that throws has
 * an unknown outcome: the owner has retired itself so the next start
 * reconciles it, and this answers `unconfirmed` instead of letting the
 * rejection reach the click's catch-all, which would say storage never opened.
 */
export async function saveDecision(
  secrets: Pick<ProtectedSecrets, "saveAuthority">,
  authority: Authority,
  proof: unknown,
): Promise<string> {
  const words = SECRET_APPROVAL_CARD_WORDS;
  try {
    const saved = await secrets.saveAuthority(authority, proof);
    return saved === "stored" ? words.allowed : words.notKept(NOT_KEPT[saved]);
  } catch {
    return words.notKept("unconfirmed");
  }
}

/**
 * The saved decisions without those naming a hidden entry (docs/secrets.md,
 * "App sign-ins", "Programs that keep running"): signing in, or giving a key
 * with a program, is its consent, so such a decision no longer applies, is
 * not shown, and the next confirmed save leaves it out.
 */
export function withoutKept(
  rules: readonly Rule[],
  entries: readonly { ref: string; discoverable?: boolean }[],
): Rule[] {
  const kept = new Set(entries.filter((entry) => !entry.discoverable).map((entry) => entry.ref));
  return rules.filter((rule) => !kept.has(rule.secret));
}

/**
 * The secrets set to Always allowed that still apply (docs/secrets.md, "Always
 * allowed"): each one a crew-visible entry kept now. A forgotten secret's
 * setting goes with it, and its reference is never given to a new one
 * (`namedSecrets`); a hidden entry's consent was its giving.
 */
export function allowedKept(
  allowed: readonly string[],
  entries: readonly { ref: string; discoverable?: boolean }[],
): string[] {
  const visible = new Set(entries.filter((entry) => entry.discoverable).map((entry) => entry.ref));
  return [...new Set(allowed)].filter((ref) => visible.has(ref));
}
