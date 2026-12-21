import type { Forge } from "../forge";

/**
 * The account fields a kept write through an account's sign-in carries: the
 * sign-in it names, where that is not its host's first account, and the
 * host's permanent number for the account it held when kept, so the click
 * sends it through that account or not at all.
 */
export function accountAskFields(
  forge: Forge,
  account: string | undefined,
): { signIn?: string; account?: string } {
  const key = forge.signInKey?.();
  return {
    ...(forge.host && key && key !== forge.host ? { signIn: key } : {}),
    ...accountField(account),
  };
}

export function accountField(account: string | undefined): { account?: string } {
  return account ? { account } : {};
}
