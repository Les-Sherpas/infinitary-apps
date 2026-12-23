import {
  BROWSER_DOOR_PORT,
  type BrowserInvite,
  type BrowsersView,
  type BrowserTailscale,
  browserLink,
  loopbackOrigin,
  tailscaleOrigin,
} from "@shared/browsers";
import type { FrameMountAnswer, FrameMountRequest } from "@shared/plugins/frameDocument";
import { BrowserPairing } from "./browserPairing";
import {
  certificateDue,
  type DoorCertificate,
  fetchCertificate,
  keptCertificate,
  readTailscaleApp,
  type TailscaleAppReading,
} from "./tailscaleApp";

/** How often the Tailscale app is asked again whether this computer has a certificate name. */
const TAILSCALE_READ_MS = 60_000;

/**
 * The desktop's frame hosts as the browser door serves them to paired
 * browsers (docs/browser-door.md, "Frames"), which the home's own program
 * holds: a key per browser for its frame paths, and the mounts it made.
 */
export type BrowserFrameServer = {
  keyOf(browserId: string): string;
  mount(browserId: string, request: FrameMountRequest): Promise<FrameMountAnswer>;
  unmount(browserId: string, mountId: string): void;
  /** A browser no longer paired: its key opens nothing and its mounts go. */
  forget(browserId: string): void;
};

/** What `invite` reads of the browser door: that it followed the open link, and where it holds the port. */
export type ServingDoor = { reconcile(): Promise<void>; serves(address: string): boolean };

export type HomeBrowserDoorOptions = {
  /** `userData/browsers`: the list, and the Tailscale certificate the door serves. */
  dir: string;
  /** The Tailscale app's command on this computer, or null where none is installed, looked for off the main thread. */
  tailscaleCommand: Promise<string | null>;
  /** Whether the organization's policy allows other computers' windows, which a browser is, here or over Tailscale. */
  allows: () => boolean;
  emit: (view: BrowsersView) => void;
  port?: number;
  now?: () => number;
  readMs?: number;
  onProblem?: (text: string) => void;
};

/**
 * The first mate's browsers (docs/browser-door.md): the pairing, and what the
 * door serves at the computer's Tailscale name. The door and the connection
 * read it; Settings -> Devices hears it whole on `inf:browsers`.
 *
 * The Tailscale certificate is fetched only after the captain's press in + A
 * browser, which says first that the name will appear in public certificate
 * logs; once one is kept for the name, it is renewed without asking.
 */
export class HomeBrowserDoor {
  readonly pairing: BrowserPairing;
  private reading: TailscaleAppReading = { state: "none" };
  private certificate: DoorCertificate | null = null;
  private fetching = false;
  private failed = false;
  private readonly connected = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private door: ServingDoor | null = null;
  private frameServer: BrowserFrameServer | null = null;
  private framed = new Set<string>();
  /** The port the door listens on and every link names. */
  readonly port: number;
  private readonly now: () => number;

  constructor(private readonly options: HomeBrowserDoorOptions) {
    this.port = options.port ?? BROWSER_DOOR_PORT;
    this.now = options.now ?? Date.now;
    this.pairing = new BrowserPairing({
      dir: options.dir,
      now: this.now,
      ...(options.onProblem ? { onProblem: options.onProblem } : {}),
    });
    this.framed = new Set(this.pairing.list().map((browser) => browser.id));
    this.pairing.subscribe(() => {
      for (const id of this.framed) if (!this.pairing.holds(id)) this.frameServer?.forget(id);
      this.framed = new Set(this.pairing.list().map((browser) => browser.id));
      this.changed();
      void this.read();
    });
    void this.read();
    this.timer = setInterval(() => void this.read(), options.readMs ?? TAILSCALE_READ_MS);
    this.timer.unref?.();
  }

  /** Whether the organization's policy allows a browser, here or over Tailscale. */
  allows(): boolean {
    return this.options.allows();
  }

  view(): BrowsersView {
    return {
      browsers: this.pairing.list().map((browser) => ({
        id: browser.id,
        name: browser.name,
        pairedAt: browser.pairedAt,
        connected: (this.connected.get(browser.id) ?? 0) > 0,
      })),
      tailscale: this.tailscale(),
      allowed: this.options.allows(),
    };
  }

  /** What Settings says of the computer's Tailscale name. */
  tailscale(): BrowserTailscale {
    const reading = this.reading;
    if (reading.state !== "ready") return reading;
    if (this.fetching) return { state: "fetching", name: reading.name };
    if (this.certificate?.name === reading.name) return { state: "ready", name: reading.name };
    if (this.failed) return { state: "failed", name: reading.name };
    return { state: "ask", name: reading.name };
  }

  /** The Tailscale address and certificate the door serves, while both are ready. */
  doorTailscale(): { addresses: readonly string[]; certificate: DoorCertificate } | null {
    const reading = this.reading;
    if (reading.state !== "ready" || this.certificate?.name !== reading.name) return null;
    return { addresses: reading.addresses, certificate: this.certificate };
  }

  /** The frames the door serves, from the home's own program; a run with no window serves none. */
  attachFrames(frames: BrowserFrameServer): void {
    this.frameServer = frames;
  }

  /** The frames a paired browser draws, or null where the home serves none or it is not paired. */
  framesFor(browserId: string): BrowserFrameServer | null {
    return this.pairing.holds(browserId) ? this.frameServer : null;
  }

  /** The door that serves this pairing, which the home starts once the window's build is found. */
  attachDoor(door: ServingDoor): void {
    this.door = door;
  }

  /**
   * A one-use link at each origin the door holds once it has followed the
   * open link. A link is never handed out at a port another program holds,
   * such as another account on this computer, which would read its code.
   */
  async invite(): Promise<BrowserInvite> {
    const { handle, code, expiresAt } = this.pairing.invite();
    await this.door?.reconcile();
    const serves = (address: string) => this.door?.serves(address) ?? false;
    const here = serves("127.0.0.1") && serves("::1");
    const served = this.doorTailscale();
    const tailscale = served?.addresses.every(serves) === true;
    if (!here && !tailscale) this.pairing.stop(handle);
    return {
      handle,
      expiresAt,
      ...(here ? { here: browserLink(loopbackOrigin(this.port), code) } : {}),
      ...(served && tailscale
        ? { tailscale: browserLink(tailscaleOrigin(served.certificate.name, this.port), code) }
        : {}),
    };
  }

  /** The captain's press after the public-logs notice: asks Tailscale for this computer's certificate. */
  async fetchTailscaleCertificate(): Promise<BrowsersView> {
    const reading = this.reading;
    if (reading.state !== "ready" || this.fetching) return this.view();
    this.fetching = true;
    this.failed = false;
    this.changed();
    try {
      const command = await this.options.tailscaleCommand;
      if (!command) throw new Error("the Tailscale app is not installed");
      this.certificate = await fetchCertificate(command, reading.name, this.options.dir);
    } catch (error) {
      this.failed = true;
      // i18n-exempt: the home's log line, which only a developer reads
      this.options.onProblem?.(`Tailscale gave no certificate: ${(error as Error).message}`);
    } finally {
      this.fetching = false;
      this.changed();
    }
    return this.view();
  }

  /** A connection of a browser opened (+1) or closed (-1), for its row's Connected. */
  noteConnection(id: string, change: 1 | -1): void {
    const count = Math.max(0, (this.connected.get(id) ?? 0) + change);
    if (count === 0) this.connected.delete(id);
    else this.connected.set(id, count);
    this.changed();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    clearInterval(this.timer);
    this.pairing.close();
    this.listeners.clear();
  }

  /** Asks the Tailscale app again while the door may listen, and renews a kept certificate that is due. */
  async read(): Promise<void> {
    const was = JSON.stringify(this.tailscale());
    // Only while the door may listen: a computer with no browser paired and no
    // link open never runs the Tailscale app's command line.
    this.reading = this.pairing.any()
      ? await readTailscaleApp(await this.options.tailscaleCommand)
      : { state: "none" };
    const reading = this.reading;
    if (reading.state === "ready") {
      if (this.certificate?.name !== reading.name)
        this.certificate = await keptCertificate(this.options.dir, reading.name, this.now());
      if (this.certificate && certificateDue(this.certificate, this.now()) && !this.fetching)
        void this.fetchTailscaleCertificate();
    }
    if (JSON.stringify(this.tailscale()) !== was) this.changed();
  }

  private changed(): void {
    this.options.emit(this.view());
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        // i18n-exempt: the home's log line, which only a developer reads
        this.options.onProblem?.(`a listener failed: ${(error as Error).message}`);
      }
    }
  }
}
