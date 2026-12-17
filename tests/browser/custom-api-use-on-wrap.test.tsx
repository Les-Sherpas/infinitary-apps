import type { AccountView } from "@shared/accounts";
import type { CustomApiView } from "@shared/customApi";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import type { DeviceSignIns } from "@shared/signIns";
import { SMALLEST_WINDOW } from "@shared/smallestWindow";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { afterNextFrame, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { within } from "./layout";
import { APP_WINDOW, openWindow } from "./window";

/**
 * Outside report #511: with one "Use on <computer>" action per computer in
 * reach (docs/custom-api.md, one action for each computer that does not yet
 * follow the connection), six or more ran past the Custom API card in
 * Simplified Chinese, cutting off Edit and the model status, and Settings
 * scrolled sideways even in a wide window. The actions wrap inside the card
 * instead, still one per computer.
 */

/** A team gateway saved on the first mate's computer, its one model checked. */
const SAVED: CustomApiView = {
  accountId: "team-gateway",
  label: "Team gateway",
  baseUrl: "https://llm.example.test/v1",
  mode: "public",
  protocol: "openai-completions",
  keyPresent: true,
  noKey: false,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  models: [
    { id: "qwen3-coder-480b", context: 262_144, output: 8192, checked: true, state: "checked" },
  ],
};

const ACCOUNT: AccountView = {
  id: "team-gateway",
  providerId: "fm-custom-0123456789abcdef",
  kind: "api_key",
  label: "Team gateway",
  enabled: true,
  connected: true,
  pinned: false,
  createdAt: Date.now() - 86_400_000,
};

/** Computers as people name them when they join; the report had six or more. */
const NAMES = [
  "Studio Mac mini",
  "Build Mac Studio",
  "MacBook Air",
  "Linux workstation",
  "Windows PC",
  "Office iMac",
  "Spare Mac mini",
  "Render box",
];

/** Each in reach, taking the home's connections and following none yet, so each is offered. */
const COMPUTERS: DeviceSignIns[] = NAMES.map((name, index) => ({
  deviceId: `computer-${index + 1}`,
  name,
  onThisMac: false,
  reach: "in-reach",
  customApi: true,
  customFromHome: true,
  signIns: {
    providers: [],
    accounts: [],
    quota: null,
    custom: [],
    forges: { signIns: [], hosts: [] },
  },
  flows: [],
}));

/** The smallest window, the size it opens at, and the reporter's wide window. */
const WINDOWS = [SMALLEST_WINDOW, APP_WINDOW, { width: 1920, height: 1080 }] as const;

const LANGUAGES = ["en", "zh-Hans"] as const;

test("with eight computers to use it on, the Custom API card keeps every Use action, Edit, Disconnect and the model status inside it and Settings never scrolls sideways, in English and Simplified Chinese", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:accounts:custom:list", [SAVED]);
  bridge.answer("inf:accounts:list", [ACCOUNT]);
  bridge.answer("inf:devices:shown", { shown: true });
  bridge.answer("inf:devices:sign-ins", COMPUTERS);
  await page.viewport(APP_WINDOW.width, APP_WINDOW.height);
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));

  const escaped: string[] = [];
  for (const language of LANGUAGES) {
    useShellStore.setState({ language });
    await expect.poll(() => document.documentElement.lang).toBe(language);
    const words = inLanguage(language, () => ({
      intelligence: m.panelSettingsIntelligence(),
      edit: m.accountsCustomApiEdit(),
      disconnect: m.accountsCustomApiDisconnect(),
      uses: NAMES.map((computer) => m.accountsCustomApiUseOn({ on: m.placeOn({ computer }) })),
    }));
    await userEvent.click(page.getByRole("tab", { name: words.intelligence, exact: true }));
    const card = await shown(`[data-custom-account="${ACCOUNT.id}"]`);
    const named = (name: string) =>
      [...card.querySelectorAll("button")].find((each) => each.innerText.trim() === name);
    await expect
      .poll(() => [...card.querySelectorAll("[data-custom-use-there] button")].map(text))
      .toEqual(words.uses);

    for (const size of WINDOWS) {
      await page.viewport(size.width, size.height);
      card.scrollIntoView({ block: "center" });
      await afterNextFrame();
      const at = `${language} at ${size.width}x${size.height}`;
      const cardBox = card.getBoundingClientRect();
      const inside = (what: string, el: Element | null | undefined) => {
        if (!el) escaped.push(`${at}: no ${what}`);
        else
          for (const edge of within(el.getBoundingClientRect(), cardBox))
            escaped.push(`${at}: ${what} past the card's ${edge}`);
      };
      for (const use of words.uses) inside(use, named(use));
      inside(words.edit, named(words.edit));
      inside(words.disconnect, named(words.disconnect));
      inside(
        "the model status",
        card.querySelector(`[data-custom-model="${SAVED.models[0]?.id}"] .fm-custom-status`),
      );
      const settings = document.querySelector<HTMLElement>('[data-screen-label="Settings"]');
      const sideways = (settings?.scrollWidth ?? 0) - (settings?.clientWidth ?? 0);
      if (!settings) escaped.push(`${at}: no Settings screen`);
      else if (sideways > 0) escaped.push(`${at}: Settings scrolls ${sideways}px sideways`);
    }
  }
  expect(escaped).toEqual([]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});

function text(el: Element): string {
  return (el as HTMLElement).innerText.trim();
}
