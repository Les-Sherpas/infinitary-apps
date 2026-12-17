import { currentLanguage } from "@shared/i18n/current";

/**
 * The bot check before a browser's first vote, note or report (docs/card-links.md, "Limits"): Cloudflare Turnstile,
 * loaded only when a person first acts, so a page that is only read loads nothing from anyone else. Its token goes to
 * the share service, which checks it with Cloudflare and keeps nothing of it.
 */

type Turnstile = {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "error-callback": () => void;
      "expired-callback": () => void;
      theme: "auto";
      language: string;
    },
  ): string | undefined;
  remove(widget: string): void;
};

let loading: Promise<Turnstile | undefined> | undefined;

function load(script: string): Promise<Turnstile | undefined> {
  const ready = () => (window as Window & { turnstile?: Turnstile }).turnstile;
  if (ready()) return Promise.resolve(ready());
  loading ??= new Promise((resolve) => {
    const tag = document.createElement("script");
    tag.src = script;
    tag.async = true;
    tag.addEventListener("load", () => resolve(ready()));
    tag.addEventListener("error", () => {
      loading = undefined;
      resolve(undefined);
    });
    document.head.append(tag);
  });
  return loading;
}

/**
 * Asks Turnstile for a token in a small dialog; the dialog closes by itself once the check passes, which for most
 * people needs no press. Undefined when the person cancels or the check cannot load.
 */
export async function askTurnstile(
  script: string,
  siteKey: string,
  heading: string,
  said: string,
  cancel: string,
): Promise<string | undefined> {
  const dialog = document.createElement("dialog");
  dialog.className = "ask verify";
  const title = document.createElement("h2");
  title.textContent = heading;
  const words = document.createElement("p");
  words.textContent = said;
  const widget = document.createElement("div");
  widget.className = "widget";
  const row = document.createElement("div");
  row.className = "row";
  const stop = document.createElement("button");
  stop.type = "button";
  stop.textContent = cancel;
  row.append(stop);
  dialog.append(title, words, widget, row);
  document.body.append(dialog);
  dialog.showModal();
  const api = await load(script);
  return new Promise((resolve) => {
    let id: string | undefined;
    let finished = false;
    const done = (token: string | undefined) => {
      if (finished) return;
      finished = true;
      if (id !== undefined) api?.remove(id);
      dialog.close();
      dialog.remove();
      resolve(token);
    };
    stop.addEventListener("click", () => done(undefined));
    dialog.addEventListener("cancel", () => done(undefined));
    if (!api || !siteKey) return done(undefined);
    id = api.render(widget, {
      sitekey: siteKey,
      callback: (token) => done(token),
      "error-callback": () => done(undefined),
      "expired-callback": () => done(undefined),
      theme: "auto",
      language: currentLanguage(),
    });
  });
}
