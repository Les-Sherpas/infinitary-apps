import { firstAccountOn, type HeldAccount, signInServingProject } from "@shared/forgeAccounts";
import { describe, expect, it } from "vitest";
import { signInServing } from "./openGitRoute";

/*
 * The rule (the task's brief, docs/forge.md "Several accounts on one host"):
 * a project's request is sent with that project's account or not sent.
 * A project that records its account is served by the sign-in holding that
 * account; one that records none, added while its host held one account,
 * by the account it used then: the host's only account, else its first.
 *
 * Bounded check: every set of up to three sign-ins drawn from three keys on
 * each of two hosts, each holding one of three accounts or none, against a
 * project on either host recording each account or none, run through the
 * git endpoint's own resolution.
 */
const HOSTS = ["github.com", "gitlab.com"] as const;
const USERS = ["583231", "9919", "1000001"] as const;
const keysOn = (host: string) => [host, `${host}+a1b2c3d4e5f60718`, `${host}+0f1e2d3c4b5a6978`];

function* heldSets(): Generator<HeldAccount[]> {
  const pool: HeldAccount[] = [];
  let createdAt = 0;
  for (const host of HOSTS)
    for (const key of keysOn(host))
      for (const user of [...USERS, undefined])
        pool.push({ key, host, user, createdAt: createdAt++ });
  const pick = function* (from: number, chosen: HeldAccount[]): Generator<HeldAccount[]> {
    yield chosen;
    if (chosen.length === 3) return;
    for (let i = from; i < pool.length; i++) {
      const next = pool[i] as HeldAccount;
      if (chosen.some((held) => held.key === next.key)) continue;
      yield* pick(i + 1, [...chosen, next]);
    }
  };
  yield* pick(0, []);
}

/** A computer's sign-ins as the endpoint reads them: each key's token names its key. */
function sourceOver(held: readonly HeldAccount[]) {
  return {
    keyServing: (project: { host: string; account?: string | null }) =>
      signInServingProject(
        project,
        held.filter((one) => one.host === project.host),
      ),
    keyOn: (host: string) => firstAccountOn(host, held),
    gitSignIn: async (key: string) =>
      held.some((one) => one.key === key)
        ? { user: "x-access-token", token: `token-of:${key}` }
        : undefined,
  };
}

describe("the account serving a project's request", () => {
  it("is the project's own account or none, for every set of up to three sign-ins", async () => {
    let cases = 0;
    for (const held of heldSets())
      for (const host of HOSTS)
        for (const account of [...USERS, undefined]) {
          cases++;
          const signIn = await signInServing(
            sourceOver(held),
            () => ({ account }),
            { kind: "task", taskId: "t" } as never,
            host,
            "octo/field-notes",
          );
          const sentWith = signIn
            ? held.find((one) => `token-of:${one.key}` === signIn.token)
            : undefined;
          const onHost = held.filter((one) => one.host === host);
          const allowed = account
            ? onHost.filter((one) => one.user === account)
            : onHost.length === 1
              ? onHost
              : onHost.filter((one) => one.key === host);
          const context = JSON.stringify({ held, host, account, sent: sentWith?.key });
          if (sentWith) expect(allowed, context).toContain(sentWith);
          else expect(allowed, context).toEqual([]);
        }
    expect(cases).toBeGreaterThan(10_000);
  });
});
