import { plainAddress } from "./addresses";

/** Where the connection listens for devices, and under which of the home's keys. */
export type Listened = { readonly addresses: readonly string[]; readonly identity: string };

/**
 * What a new set of addresses changes for the listeners already open: those on an
 * address that stays keep listening, with the devices that came through them, and
 * only the rest close. A new key closes every one, since each shows the old key.
 */
export function listenChange(
  was: Listened | null,
  want: Listened,
): { keep: string[]; close: string[]; open: string[] } {
  const rekeyed = was !== null && was.identity !== want.identity;
  const before = was?.addresses ?? [];
  const keep = rekeyed ? [] : before.filter((address) => has(want.addresses, address));
  return {
    keep,
    close: before.filter((address) => !has(keep, address)),
    open: want.addresses.filter((address) => !has(keep, address)),
  };
}

/**
 * Whether a device's socket came in on one of these addresses. A socket that does
 * not say where it came in counts as on none, so it closes rather than outlive the
 * listener it may have come through.
 */
export function cameThrough(localAddress: string | undefined, addresses: readonly string[]) {
  return localAddress !== undefined && has(addresses, localAddress);
}

const has = (addresses: readonly string[], address: string) =>
  addresses.some((one) => plainAddress(one) === plainAddress(address));
