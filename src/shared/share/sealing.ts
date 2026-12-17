/**
 * Sealing a card shared as a link (INF-14427, docs/card-links.md, "Sealing"). The link's key is 32 random bytes that
 * travel only after the `#` of the link, which browsers never send to a server. Each purpose takes its own key, derived
 * from the link's key with HKDF-SHA256, so a key that unseals notes can never open the card and a vote digest says
 * nothing about either. The app that shares and the page that opens use this one module, through WebCrypto, which the
 * desktop's Node and every browser the page runs in both carry.
 */

/** The link's key in bytes; the share service expects its base64url form, 43 characters, only in a report. */
export const SHARE_KEY_BYTES = 32;
/** AES-GCM's nonce in bytes, written before the ciphertext (docs/share-service.md, "Sealed"). */
const NONCE_BYTES = 12;
/** AES-GCM's tag in bytes, written after the ciphertext. */
const TAG_BYTES = 16;
/** The salt every derivation uses: a version, so a later scheme derives different keys from the same link key. */
// i18n-exempt: key derivation bytes, never shown as words
const DERIVATION_SALT = "infinitary share v1";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** The keys one link's key gives: the card's, the notes', the author's shown decision's, and the votes' digests. */
export type ShareKeys = { card: CryptoKey; note: CryptoKey; decision: CryptoKey; vote: CryptoKey };

export function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** The bytes of base64url text, or undefined for text that is not exactly that. */
export function fromBase64url(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return undefined;
  const padded =
    text.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (text.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    // atob accepts stray bits in the last character; the round trip refuses text that names other bytes.
    return base64url(bytes) === text ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The same bytes over a plain ArrayBuffer, as WebCrypto's types ask: a Node Buffer or a view of shared memory is
 * copied, since WebCrypto refuses a SharedArrayBuffer.
 */
function owned(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

/** A new link key. */
export function newShareKey(): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(SHARE_KEY_BYTES));
}

async function derived(
  base: CryptoKey,
  purpose: string,
  use: "seal" | "digest",
): Promise<CryptoKey> {
  const params = {
    name: "HKDF",
    hash: "SHA-256",
    salt: encoder.encode(DERIVATION_SALT),
    info: encoder.encode(purpose),
  };
  return use === "seal"
    ? crypto.subtle.deriveKey(params, base, { name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
      ])
    : crypto.subtle.deriveKey(params, base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, [
        "sign",
      ]);
}

/** Every key a link's key gives. Refuses a key of the wrong length, as a link cut short gives. */
export async function shareKeys(linkKey: Uint8Array): Promise<ShareKeys> {
  if (linkKey.length !== SHARE_KEY_BYTES)
    throw new Error(`A link key is ${SHARE_KEY_BYTES} bytes.`);
  const base = await crypto.subtle.importKey("raw", owned(linkKey), "HKDF", false, ["deriveKey"]);
  const [card, note, decision, vote] = await Promise.all([
    derived(base, "card", "seal"),
    derived(base, "note", "seal"),
    derived(base, "decision", "seal"),
    derived(base, "vote", "digest"),
  ]);
  return { card, note, decision, vote };
}

/** Sealed bytes: a fresh nonce, then the ciphertext with its tag, as the share service checks them. */
export async function seal(key: CryptoKey, bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, owned(bytes)),
  );
  const out = new Uint8Array(NONCE_BYTES + sealed.length);
  out.set(nonce);
  out.set(sealed, NONCE_BYTES);
  return out;
}

/** The bytes sealed under `key`, or undefined when they were sealed under another key or changed on the way. */
export async function unseal(
  key: CryptoKey,
  sealed: Uint8Array,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (sealed.length < NONCE_BYTES + TAG_BYTES) return undefined;
  try {
    const nonce = owned(sealed.subarray(0, NONCE_BYTES));
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: nonce },
        key,
        owned(sealed.subarray(NONCE_BYTES)),
      ),
    );
  } catch {
    return undefined;
  }
}

/** Sealed text as the share service carries a note or a decision: base64url of the sealed UTF-8 of `value`'s JSON. */
export async function sealJson(key: CryptoKey, value: unknown): Promise<string> {
  return base64url(await seal(key, encoder.encode(JSON.stringify(value))));
}

/** The JSON value of sealed text, or undefined when it does not open under `key` or is not JSON. */
export async function unsealJson(key: CryptoKey, text: string): Promise<unknown> {
  const bytes = fromBase64url(text);
  const opened = bytes && (await unseal(key, bytes));
  if (!opened) return undefined;
  try {
    return JSON.parse(decoder.decode(opened));
  } catch {
    return undefined;
  }
}

/**
 * A vote digest: HMAC-SHA256 of the parts as one JSON array, so no two lists of parts give the same message. The
 * service counts by these and never learns the words.
 */
export async function voteDigest(key: CryptoKey, ...parts: string[]): Promise<string> {
  return base64url(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(JSON.stringify(parts)))),
  );
}
