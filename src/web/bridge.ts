import { BROWSER_FRAME_BASE_GLOBAL, browserFrameBase } from "@shared/browserFrames";
import {
  BROWSER_LINK_PATH,
  BROWSER_PAIR_PATH,
  type BrowserPageFacts,
  browserPageFactsSchema,
  browserPairGrantSchema,
  browserPairRefusalSchema,
} from "@shared/browsers";
import { textDirection } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import { computerLanguage, defaultLanguage, startLanguage } from "@shared/i18n/start";
import { boundCommand, isShellCommand, type KeyPress } from "@shared/keyboard";
import { desktopConventions, PLATFORM_ATTRIBUTE } from "@shared/platform";
import { createApi } from "../preload/api";
import { forgetKey, keepKey, keptKey, newKeys, publicKeyText } from "./browserKey";
import { type DoorContact, DoorLink, type DoorWelcome } from "./doorLink";
import { answerHere, installedKeymap, type StandInContext } from "./standIns";

/**
 * The page the browser door serves (docs/browser-door.md, "The page"): it
 * pairs this browser with a link's code, or proves the key it kept, then
 * builds the window's own API over the door's connection, as the desktop's
 * preload builds it over Electron's, and only then loads the window's own
 * scripts, which find it at `window.infinitary` as they always have.
 */

type Handler = (event: unknown, raw: unknown) => void;

function facts(): BrowserPageFacts {
  const block = document.getElementById("inf-browser-page");
  return browserPageFactsSchema.parse(JSON.parse(block?.textContent ?? "null"));
}

/** Which desktop this browser runs on, as the window's rows and keys read it from `data-platform`. */
function browserPlatform(): string {
  const said = navigator.userAgent;
  if (/Windows/i.test(said)) return "win32";
  if (/Mac OS X|Macintosh|iPhone|iPad/i.test(said)) return "darwin";
  return "linux";
}

/** Words this browser says for itself on the first mate's list, such as Chrome on a Mac. */
function browserName(platform: string): string {
  const said = navigator.userAgent;
  const browser = /Edg\//.test(said)
    ? "Edge"
    : /Firefox\//.test(said)
      ? "Firefox"
      : /Chrome\//.test(said)
        ? "Chrome"
        : /Safari\//.test(said)
          ? "Safari"
          : "Browser";
  const system = platform === "win32" ? "Windows" : platform === "darwin" ? "Mac" : "Linux";
  return m.devicesBrowserNameOn({ browser, system });
}

/** One line in place of the window, until the window loads. */
function say(words: string): void {
  const root = document.getElementById("root");
  if (!root) return;
  const line = document.createElement("p");
  line.className = "inf-browser-page-line";
  line.textContent = words;
  root.replaceChildren(line);
}

async function pair(code: string, platform: string): Promise<boolean> {
  say(m.devicesBrowserPagePairing());
  let keys: CryptoKeyPair;
  try {
    keys = await newKeys();
  } catch {
    say(m.devicesBrowserPageNoKeys());
    return false;
  }
  const answer = await fetch(BROWSER_PAIR_PATH, {
    method: "POST",
    cache: "no-store",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code,
      publicKey: await publicKeyText(keys),
      name: browserName(platform),
    }),
  }).catch(() => null);
  const body: unknown = await answer?.json().catch(() => null);
  const grant = browserPairGrantSchema.safeParse(body);
  if (!answer?.ok || !grant.success) {
    const refusal = browserPairRefusalSchema.safeParse(body);
    const refused = refusal.success ? refusal.data.refused : "unknown";
    say(
      refused === "used" || refused === "paired"
        ? m.devicesBrowserPageUsed()
        : refused === "expired"
          ? m.devicesBrowserPageExpired()
          : m.devicesBrowserPageUnknown(),
    );
    return false;
  }
  try {
    await keepKey({ browserId: grant.data.browserId, keys });
  } catch {
    say(m.devicesBrowserPageNoKeys());
    return false;
  }
  return true;
}

/** A key as the desktop's program reads it before the page does (src/main/keyboard.ts, `pressOfInput`). */
function pressOf(event: KeyboardEvent): KeyPress {
  return {
    key: event.key,
    code: event.code,
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    composing: event.isComposing,
    repeat: event.repeat,
  };
}

async function start(): Promise<void> {
  const page = facts();
  const platform = browserPlatform();
  const system = desktopConventions(platform).keys;
  const computer = computerLanguage(navigator.languages);
  await startLanguage(navigator.languages);
  const language = defaultLanguage(computer);
  const root = document.documentElement;
  root.setAttribute(PLATFORM_ATTRIBUTE, platform);
  root.setAttribute("lang", language);
  root.setAttribute("dir", textDirection(language));

  const code = location.pathname === BROWSER_LINK_PATH ? location.hash.slice(1) : "";
  if (code) {
    // The code leaves the address bar and history before anything else runs.
    history.replaceState(null, "", "/");
    if (!(await pair(code, platform))) return;
  }
  const key = await keptKey().catch(() => null);
  if (!key) {
    say(m.devicesBrowserPageNotPaired());
    return;
  }

  const handlers = new Map<string, Set<Handler>>();
  const push = (channel: string, payload: unknown) => {
    for (const handler of handlers.get(channel) ?? []) handler(undefined, payload);
  };
  let contact: DoorContact = "reaching";
  let welcome: DoorWelcome | null = null;
  let heardAt: number | null = null;
  let caughtUp = 0;
  let linkBack = 0;
  let welcomes = 0;
  let controlOff = false;
  const thisMac = () => ({
    role: "view" as const,
    deviceId: key.browserId,
    name: welcome?.name ?? location.hostname,
    address: location.host,
    joinedAt: 0,
    contact,
    ...(controlOff ? { controlOff: true as const } : {}),
    readOnly: welcome && welcome.access === "read" ? ("newer-there" as const) : null,
    // The first mate's computer leads its own updates and settings, as it does for a desktop view.
    homeUpdates: true as const,
    homeUpdateChecks: true as const,
    homeSettings: true as const,
    anyFiles: true as const,
    panelSettings: true as const,
    heardAt,
    caughtUp,
    ...(linkBack > 0 ? { linkBack } : {}),
  });
  const link = new DoorLink({
    facts: page,
    key,
    onPush: push,
    onContact: (now, said) => {
      contact = now;
      if (said) {
        controlOff = false;
        welcome = said;
        // Set before the welcome's pushes are handed on, so every card and panel drawn after it
        // loads its frames from this browser's paths on the door (docs/browser-door.md, "Frames").
        const base = said.frameKey ? browserFrameBase(page.origin, said.frameKey) : undefined;
        Object.assign(globalThis, { [BROWSER_FRAME_BASE_GLOBAL]: base });
        heardAt = Date.now();
        welcomes++;
        if (said.catchUp === "reload") caughtUp++;
        if (welcomes > 1) linkBack++;
      }
      push("inf:devices:this-mac", thisMac());
    },
    onEnding: (ending) => {
      void forgetKey().finally(() =>
        say(ending === "removed" ? m.devicesBrowserPageRemoved() : m.devicesBrowserPageNotPaired()),
      );
    },
    // The home still lists this browser and waits for a yes there, so the key stays and the
    // window says Can control is off, as a computer's window does.
    onControlOff: () => {
      controlOff = true;
      push("inf:devices:this-mac", thisMac());
    },
  });
  const context: StandInContext = {
    system,
    push,
    thisMac,
    appVersion: page.appVersion,
    leave: () => {
      link.leave();
      void forgetKey().finally(() => location.reload());
    },
    ask: (channel, args) => link.invoke(channel, args),
  };
  const api = createApi(
    {
      invoke: async (channel, ...args) => {
        if (channel === "inf:window:fence") {
          // Every push the socket brought was handed on before this answer settles.
          const [token] = args as [string];
          queueMicrotask(() => push("inf:window:fence", { token }));
          return { ok: true };
        }
        if (channel === "inf:keyboard:offer") {
          const [offered] = args as [KeyPress];
          const id = boundCommand(offered, { notTyping: true }, installedKeymap(system).bindings);
          if (id !== undefined && isShellCommand(id)) push("inf:keyboard:command", { command: id });
          return { ok: true };
        }
        const here = answerHere(channel, args, context);
        return here ? here.value : link.invoke(channel, args);
      },
      on: (channel, handler) => {
        const set = handlers.get(channel) ?? new Set();
        set.add(handler);
        handlers.set(channel, set);
      },
      off: (channel, handler) => handlers.get(channel)?.delete(handler),
    },
    // A browser's file has no path on any disk: the window reads its bytes instead.
    { pathForFile: () => "" },
  );
  const frozen = Object.freeze(api);
  Object.assign(window, { infinitary: frozen, firstmate: frozen });

  // Keys the window takes anywhere, typing or not, as the desktop's program takes them first.
  window.addEventListener(
    "keydown",
    (event) => {
      const press = pressOf(event);
      const id = boundCommand(press, { notTyping: false }, installedKeymap(system).bindings);
      if (id === undefined || !isShellCommand(id)) return;
      event.preventDefault();
      event.stopPropagation();
      push("inf:keyboard:taken", {});
      push("inf:keyboard:command", { command: id });
    },
    { capture: true },
  );

  link.start();
  for (const href of page.styles) {
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = href;
    document.head.append(sheet);
  }
  document.getElementById("root")?.replaceChildren();
  for (const src of page.scripts) {
    const script = document.createElement("script");
    script.type = "module";
    script.src = src;
    document.head.append(script);
  }
}

void start();
