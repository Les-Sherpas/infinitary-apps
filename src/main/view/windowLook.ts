import { ACTIONS } from "@shared/actions";
import { HERE } from "@shared/deviceNames";
import { type CoreInvokeChannel, type InvokeResponse, parseInvokeRequest } from "@shared/ipc";
import type { PanelSettingName } from "@shared/panelSettingNames";
import { panelSettingsNow } from "@shared/panelSettings";
import type { ViewLook } from "./viewLook";

/** Channels answered from this Mac's own look. */
export const OWN_LOOK = new Set<CoreInvokeChannel>([
  "inf:shell:preferences",
  "inf:settings:appearance:get",
  "inf:settings:appearance:set",
  "inf:settings:layout:get",
  "inf:settings:layout:set",
]);

export function answerOwnLook(
  look: ViewLook,
  channel: CoreInvokeChannel,
  rawArgs: unknown[],
): unknown {
  switch (channel) {
    case "inf:shell:preferences":
      return look.get();
    case "inf:settings:appearance:get":
      return look.get().appearance;
    case "inf:settings:layout:get":
      return look.get().layout;
    case "inf:settings:appearance:set": {
      const [appearance] = parseInvokeRequest("inf:settings:appearance:set", rawArgs);
      return look.setAppearance(appearance);
    }
    case "inf:settings:layout:set": {
      const [layout] = parseInvokeRequest("inf:settings:layout:set", rawArgs);
      return look.setLayout(layout);
    }
    default:
      throw new Error(`${channel} is not ${HERE.this}'s own.`);
  }
}

/**
 * What a window beside this computer's own first mate asks of that first mate
 * while it shows another: its look, and the list of own styles and themes
 * that look shows, so Remove acts on the list Settings lists
 * (docs/view.md, "Several first mates").
 */
export const WINDOW_LOOK = new Set<CoreInvokeChannel>([
  ...OWN_LOOK,
  "inf:settings:own-list:get",
  "inf:settings:own-list:remove",
]);

/**
 * A panel's `settings.current` in a window whose look is not the answering
 * first mate's (docs/view.md): a line whose current answer is one of the
 * look's channels (`OWN_LOOK`), such as the theme or the music, is read by
 * `readLook`, as the window draws it, and only the rest is asked by
 * `askRest`, which an empty rest never calls.
 */
export async function settingsNowWithLook(
  rawArgs: unknown[],
  askRest: (names: PanelSettingName[]) => Promise<unknown>,
  readLook: (channel: CoreInvokeChannel) => Promise<unknown>,
): Promise<InvokeResponse<"inf:settings:current">> {
  const [names] = parseInvokeRequest("inf:settings:current", rawArgs);
  const current = (name: PanelSettingName) => ACTIONS[name].current as CoreInvokeChannel;
  const inLook = (name: PanelSettingName) => OWN_LOOK.has(current(name));
  const rest = names.filter((name) => !inLook(name));
  const asked = rest.length > 0 ? ((await askRest(rest)) as object) : {};
  const here = await panelSettingsNow(names.filter(inLook), (name) => readLook(current(name)));
  return { ...asked, ...here } as InvokeResponse<"inf:settings:current">;
}
