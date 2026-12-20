import { forgeOf } from "@shared/forge";
import * as m from "@shared/i18n/messages.generated";
import type { RepoSetupSpec } from "@shared/repos";
import type { CoreServices } from "../coreServices";
import { SignInRequiredError, signInRefusal } from "./signInRefusal";

/**
 * The account a project added or moved onto a host with several accounts
 * takes (docs/forge.md, "Several accounts on one host"): the one that can
 * open it, else the only one of those that can push. None that can open
 * it asks for a sign-in; several that can open it, none or several of which
 * can push, take `chosen`, the person's Account choice, when it is one of
 * them and else ask for one; a read that failed says the check could not be
 * made. Each refusal throws. Nothing while the host holds one account,
 * which serves it unrecorded.
 */
export async function accountForOrigin(
  services: Pick<CoreServices, "forgeAccountToAdd" | "forges">,
  origin: string,
  chosen?: string,
): Promise<string | undefined> {
  const found = await services.forgeAccountToAdd(origin);
  if (found.kind === "use") return found.account;
  if (found.kind === "choose") {
    if (found.accounts.some((account) => account.user === chosen)) return chosen;
    throw new Error(
      m.settingsAddProjectChooseAccount({
        accounts: found.accounts.map((account) => account.login ?? account.user).join(", "),
      }),
    );
  }
  const name = services.forges.nameOf(found.host) ?? found.host;
  if (found.kind === "unknown")
    throw new Error(m.settingsAddProjectAccountCheckFailed({ host: name }));
  const where = forgeOf(origin, services.forges.knownHosts());
  throw new SignInRequiredError(
    m.settingsAddProjectNoAccountOpens({ host: name }),
    signInRefusal({
      host: found.host,
      name,
      // i18n-exempt: a refusal served to the first mate, which stays English
      context: `${where.name ?? "This project"} could not be added. Sign in to an account that can open it, then try again.`,
    }),
  );
}

/** A clone that names no account takes the one `accountForOrigin` answers. */
export async function withForgeAccount(
  services: Pick<CoreServices, "forgeAccountToAdd" | "forges">,
  spec: RepoSetupSpec,
): Promise<RepoSetupSpec> {
  if (spec.kind !== "clone" || spec.forgeAccount) return spec;
  const account = await accountForOrigin(services, spec.origin, spec.accountChoice);
  return account ? { ...spec, forgeAccount: account } : spec;
}

/**
 * The account a folder being adopted takes, from the address its git names,
 * read before anything is added so a refusal leaves nothing behind.
 */
export async function adoptingAccount(
  services: Pick<CoreServices, "forgeAccountToAdd" | "forges" | "repos">,
  spec: RepoSetupSpec,
): Promise<string | undefined> {
  if (spec.kind !== "adopt") return undefined;
  const checked = await services.repos.check(spec);
  if ("existing" in checked || !checked.origin) return undefined;
  return accountForOrigin(services, checked.origin, spec.accountChoice);
}
