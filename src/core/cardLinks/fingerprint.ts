import { createPrivateKey, hkdfSync } from "node:crypto";
import type { CardLinkStore } from "./cardLinkStore";

/**
 * The first mate's share fingerprint (docs/card-links.md, "The first mate's fingerprint"): what the share service counts open
 * links against, with no account. It is derived one way, with HKDF-SHA256, from the private half of the home's
 * identity key, so it says nothing of the key and cannot be matched to a paired device's pin, which hashes the public
 * half. The salt names the scheme, so another use of the same key derives other bytes.
 */
// i18n-exempt: key derivation bytes, never shown as words
const SALT = "infinitary share fingerprint v1";
// i18n-exempt: key derivation bytes, never shown as words
const INFO = "share fingerprint";

/** The fingerprint a home key's PKCS#8 PEM gives: 32 bytes, base64url, 43 characters, as the service checks it. */
export function deriveFingerprint(privateKeyPem: string): string {
  const der = createPrivateKey(privateKeyPem).export({ type: "pkcs8", format: "der" });
  return Buffer.from(hkdfSync("sha256", der, SALT, INFO, 32)).toString("base64url");
}

/**
 * The fingerprint a new link carries. The saved one wins; with none saved, it is derived from the home key - which
 * `homeKey` makes when there is none, opening no connection - and saved. So losing only the identity key, or only the
 * saved copy, never changes it: the other gives it back.
 */
export function shareFingerprint(store: CardLinkStore, homeKey: () => string): string {
  const saved = store.fingerprint();
  if (saved) return saved.fingerprint;
  return store.keepFingerprint(deriveFingerprint(homeKey()));
}
