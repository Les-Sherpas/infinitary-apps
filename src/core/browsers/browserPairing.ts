import { createHash, createPublicKey, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  type BrowserId,
  type BrowserPairRefusal,
  type BrowserPairRequest,
  browserIdSchema,
  browserPublicKeySchema,
} from "@shared/browsers";
import { z } from "zod";
import { writePrivate } from "../devices/identity";

/** How long a link + A browser made stays open, as a device's does (docs/devices.md, "The link"). */
export const BROWSER_LINK_MS = 10 * 60_000;

/** The most browsers one first mate keeps; + A browser makes no link past it. */
export const BROWSERS_MAX = 256;

const BROWSERS_FILE = "browsers.json";

const savedBrowserSchema = z.strictObject({
  id: browserIdSchema,
  name: z.string().min(1).max(64),
  publicKey: browserPublicKeySchema,
  pairedAt: z.number().int().nonnegative(),
});
export type SavedBrowser = z.infer<typeof savedBrowserSchema>;

const savedFileSchema = z.strictObject({
  version: z.literal(1),
  browsers: z.array(savedBrowserSchema).max(BROWSERS_MAX),
});

type Link = { handle: string; codeHash: string; expiresAt: number; spent: boolean };

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** Whether `text` is a P-256 public key in SPKI form, base64url, as WebCrypto exports one. */
export function isP256Key(text: string): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(text, "base64url"),
      format: "der",
      type: "spki",
    });
    return key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1";
  } catch {
    return false;
  }
}

export type BrowserClaim =
  | { ok: true; browserId: BrowserId }
  | { ok: false; refused: BrowserPairRefusal };

/**
 * The browsers paired with this first mate (docs/browser-door.md, "Pairing"):
 * the one writer of `userData/browsers/browsers.json`, and the links + A
 * browser makes, kept in memory as only their code's SHA-256.
 *
 * A browser is kept by its public key alone, never anything it could replay:
 * its private key never leaves the browser, which made it non-extractable, so
 * not even the page can read it. Removing one takes its key off the list before the listeners
 * hear of it, so the door and the connection refuse it in the same call.
 */
export class BrowserPairing {
  private readonly dir: string;
  private readonly now: () => number;
  private browsers: SavedBrowser[];
  private readonly links = new Map<string, Link>();
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(options: { dir: string; now?: () => number; onProblem?: (text: string) => void }) {
    this.dir = options.dir;
    this.now = options.now ?? Date.now;
    this.browsers = [];
    const path = join(this.dir, BROWSERS_FILE);
    if (existsSync(path)) {
      try {
        this.browsers = savedFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).browsers;
      } catch (error) {
        // An unreadable list pairs nothing: every browser pairs again, and none
        // is let in on a guess. A copy stays beside it for a person to look at,
        // since the next pairing or removal saves over the list itself.
        // i18n-exempt: the home's log line, which only a developer reads
        options.onProblem?.(`the browsers list could not be read: ${(error as Error).message}`);
        try {
          copyFileSync(path, `${path}.unreadable`);
        } catch (copying) {
          // i18n-exempt: the home's log line, which only a developer reads
          options.onProblem?.(`its copy could not be kept: ${(copying as Error).message}`);
        }
      }
    }
  }

  /** Each paired browser, oldest first. */
  list(): readonly SavedBrowser[] {
    return this.browsers;
  }

  /** Whether a browser is paired or a link is open: the door listens only then. */
  any(): boolean {
    return this.browsers.length > 0 || this.linkOpen();
  }

  linkOpen(): boolean {
    const now = this.now();
    for (const link of this.links.values()) if (!link.spent && link.expiresAt > now) return true;
    return false;
  }

  holds(id: string): boolean {
    return this.browsers.some((browser) => browser.id === id);
  }

  /** The public key a paired browser signs with, or undefined when none by that id is paired. */
  keyOf(id: string): string | undefined {
    return this.browsers.find((browser) => browser.id === id)?.publicKey;
  }

  nameOf(id: string): string | undefined {
    return this.browsers.find((browser) => browser.id === id)?.name;
  }

  /** A new one-use link's code, open for `BROWSER_LINK_MS`; the listeners hear it, so the door opens. */
  invite(): { handle: string; code: string; expiresAt: number } {
    if (this.browsers.length >= BROWSERS_MAX)
      throw new Error(`This first mate keeps at most ${BROWSERS_MAX} browsers. Remove one first.`);
    const code = randomBytes(32).toString("base64url");
    const handle = randomUUID();
    const expiresAt = this.now() + BROWSER_LINK_MS;
    this.links.set(handle, { handle, codeHash: hash(code), expiresAt, spent: false });
    // The door closes again once the link runs out with nothing paired.
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.links.delete(handle);
      this.tell();
    }, BROWSER_LINK_MS + 1);
    timer.unref?.();
    this.timers.add(timer);
    this.tell();
    return { handle, code, expiresAt };
  }

  /** Stop it: the link opens nothing from now on. */
  stop(handle: string): void {
    if (this.links.delete(handle)) this.tell();
  }

  /** A browser uses its link once, with the public key it made for this first mate. */
  claim(request: BrowserPairRequest): BrowserClaim {
    if (!isP256Key(request.publicKey)) return { ok: false, refused: "malformed" };
    const codeHash = hash(request.code);
    const link = [...this.links.values()].find((each) => each.codeHash === codeHash);
    if (!link) return { ok: false, refused: "unknown" };
    if (link.spent) return { ok: false, refused: "used" };
    if (link.expiresAt <= this.now()) return { ok: false, refused: "expired" };
    if (this.browsers.some((browser) => browser.publicKey === request.publicKey))
      return { ok: false, refused: "paired" };
    // Spent before anything is written, so a link opens one browser at most;
    // kept until it would have run out, so its code reads as used.
    link.spent = true;
    const browser: SavedBrowser = {
      id: `browser-${randomUUID()}`,
      name: request.name,
      publicKey: request.publicKey,
      pairedAt: this.now(),
    };
    this.save([...this.browsers, browser]);
    this.tell();
    return { ok: true, browserId: browser.id as BrowserId };
  }

  /** Remove: the browser's key comes off the list, and every listener hears it before this returns. */
  remove(id: string): boolean {
    if (!this.holds(id)) return false;
    this.save(this.browsers.filter((browser) => browser.id !== id));
    this.tell();
    return true;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.links.clear();
  }

  private save(browsers: SavedBrowser[]): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    chmodSync(this.dir, 0o700);
    if (browsers.length === 0) rmSync(join(this.dir, BROWSERS_FILE), { force: true });
    else
      writePrivate(
        join(this.dir, BROWSERS_FILE),
        `${JSON.stringify(savedFileSchema.parse({ version: 1, browsers }), null, 2)}\n`,
      );
    this.browsers = browsers;
  }

  private tell(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // One listener's failure never keeps another from hearing a removal.
      }
    }
  }
}
