import { forgeOf } from "@shared/forge";
import * as m from "@shared/i18n/messages.generated";
import type { RepoSetupSpec } from "@shared/repos";
import type { CoreServices } from "../coreServices";
import { SignInRequiredError, signInRefusal } from "./signInRefusal";

/**
 * A clone on a host with several accounts takes the one that can open it
 * (docs/forge.md, "Several accounts on one host"): none asks for a
 * sign-in, several that can push ask the person to pick one.
 */
export async function withForgeAccount(
  services: Pick<CoreServices, "forgeAccountToAdd" | "forges">,
  spec: RepoSetupSpec,
): Promise<RepoSetupSpec> {
  if (spec.kind !== "clone" || spec.forgeAccount) return spec;
  const found = await services.forgeAccountToAdd(spec.origin);
  if (found.kind === "use") return found.account ? { ...spec, forgeAccount: found.account } : spec;
  if (found.kind === "none") {
    const name = services.forges.nameOf(found.host) ?? found.host;
    const where = forgeOf(spec.origin, services.forges.knownHosts());
    throw new SignInRequiredError(
      m.settingsAddProjectNoAccountOpens({ host: name }),
      signInRefusal({
        host: found.host,
        name,
        // i18n-exempt: a refusal served to the first mate, which stays English
        context: `${where.name ?? "This project"} could not be cloned. Sign in to an account that can open it, then try again.`,
      }),
    );
  }
  throw new Error(
    m.settingsAddProjectChooseAccount({
      accounts: found.accounts.map((account) => account.login ?? account.user).join(", "),
    }),
  );
}
