import { describe, expect, it } from "vitest";
import { ACTIONS } from "./actions";
import type { ChannelDeclaration } from "./channels/common";
import { invokeContract } from "./ipc";
import { type PanelChangePlace, panelChangePlace } from "./panelChangePlace";
import { PANEL_CHANGE_NAMES, PANEL_CHANGES } from "./panelChanges";
import { isWindowChannel } from "./windowAsks";

/**
 * The window's page keeps the message contract out of its bundle, so a
 * panel's setting places are written out (`panelChangePlace.ts`). Formal
 * verification, bounded check over every setting in the panel catalog: each
 * place is the one its catalog line's change request has in the contract
 * (docs/ui-plugins.md, "Changing settings"), and a setting no panel may be
 * granted stays home.
 */
function contractPlace(action: string): PanelChangePlace {
  if (!(PANEL_CHANGE_NAMES as readonly string[]).includes(action)) return "home";
  const change = ACTIONS[action as keyof typeof ACTIONS].change;
  if (!change) return "home";
  if (isWindowChannel(change)) return "window";
  const declared = (invokeContract as Record<string, ChannelDeclaration | undefined>)[change];
  return declared?.reach === "views" ? "shared" : "home";
}

describe("where a panel's setting change lives", () => {
  it("is the place its change request has in the contract, for every setting", () => {
    const names = Object.keys(PANEL_CHANGES);
    expect(names.length).toBeGreaterThan(PANEL_CHANGE_NAMES.length);
    for (const action of names)
      expect(panelChangePlace(action), action).toBe(contractPlace(action));
  });

  it("stays home for a name outside the catalog", () => {
    expect(panelChangePlace("not-a-setting")).toBe("home");
  });
});
