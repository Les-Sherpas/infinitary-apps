import type { IntegrationView } from "@shared/integrations";
import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { inLanguage } from "../../src/shared/i18n/current";
import * as m from "../../src/shared/i18n/messages.generated";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A Settings -> Integrations row ends with its expand arrow, after its ⋯ menu,
 * as the app's other folding rows end theirs (the ask: the arrow sat right
 * after the row's name, while "it's a lot more common for such arrow icons to
 * show up on the right-most end of the row"). The arrow is the row's last
 * control at the line's end in both reading directions, and a press on the
 * row's empty space opens and closes it.
 * Fixture: a Google sign-in and a program MCP server, as Settings lists them.
 */

const ROWS: IntegrationView[] = [
  {
    id: "google",
    kind: "google",
    name: "Google",
    account: "octo@example.com",
    health: "ok",
    paused: false,
    actions: [
      { name: "gmail_read", label: "Read mail", effect: "reads", enabled: true, rule: "allow" },
    ],
  },
  {
    id: "mcp-notes",
    kind: "mcp",
    name: "Notes server",
    account: null,
    runs: "npx -y notes-mcp",
    runsAt: { kind: "program" },
    runsRevision: "3f9c".repeat(16),
    health: "ok",
    paused: false,
    actions: [
      { name: "read_note", label: "Read note", effect: "reads", enabled: true, rule: "allow" },
    ],
  },
];

/** The row's controls in drawing order, and where its arrow sits among them on the line. */
function arrowPlace(id: string) {
  const row = document.querySelector<HTMLElement>(`[data-integration-row="${id}"]`);
  if (!row) throw new Error(`no row ${id}`);
  const controls = [...row.querySelectorAll<HTMLElement>("button")];
  const arrow = row.querySelector<HTMLElement>(`[data-integration-toggle="${id}"]`);
  if (!arrow) throw new Error(`row ${id} has no arrow`);
  const box = arrow.getBoundingClientRect();
  const others = controls.filter((c) => c !== arrow).map((c) => c.getBoundingClientRect());
  return {
    last: controls.at(-1) === arrow,
    rightmost: others.every((other) => other.right <= box.left),
    leftmost: others.every((other) => other.left >= box.right),
  };
}

test("each integration row ends with its expand arrow, after the ⋯ menu, in both directions", async () => {
  await openSize();
  const home = freshHome();
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge({
    ...home,
    "inf:integrations:list": {
      ...(home["inf:integrations:list"] as InvokeResponse<"inf:integrations:list">),
      integrations: ROWS,
    },
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Integrations", exact: true }));
  await expect.poll(() => document.querySelectorAll("[data-integration-toggle]").length).toBe(2);

  for (const row of ROWS)
    expect(arrowPlace(row.id)).toEqual({ last: true, rightmost: true, leftmost: false });

  // A press on the row's name, which is not a control, opens it and a second closes it.
  const expanded = () =>
    document.querySelector('[data-integration-toggle="google"]')?.getAttribute("aria-expanded");
  const name = page.elementLocator(
    document.querySelector('[data-integration-row="google"] .fm-forges-name') as HTMLElement,
  );
  await userEvent.click(name);
  await expect.poll(expanded).toBe("true");
  await userEvent.click(name);
  await expect.poll(expanded).toBe("false");

  bridge.push("inf:shell:preferences", {
    ...prefs,
    appearance: { ...prefs.appearance, language: "ar" },
  });
  await expect.poll(() => document.documentElement.dir).toBe("rtl");
  // A new language draws Settings again from its first page.
  await userEvent.click(
    page.getByRole("tab", {
      name: inLanguage("ar", () => m.panelSettingsIntegrations()),
      exact: true,
    }),
  );
  await expect.poll(() => document.querySelectorAll("[data-integration-toggle]").length).toBe(2);
  for (const row of ROWS)
    expect(arrowPlace(row.id)).toEqual({ last: true, rightmost: false, leftmost: true });
});
