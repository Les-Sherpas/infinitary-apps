import { integrationsMcpGrantStale } from "@shared/i18n/messages.generated";
import type {
  IntegrationActionView,
  IntegrationsView,
  IntegrationView,
} from "@shared/integrations";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * A rule press in Settings -> Integrations shows the rule it asked for at
 * once, before the home answers (the ask: on an MCP server of 280 actions,
 * each press showed nothing until the home had built the whole view again,
 * and the list "glitches a lot"). The newest press of a button decides what
 * it shows, so an earlier answer never flips it back, and a press the home
 * refuses goes back to the rule the home holds, with the refusal shown.
 */

const ACTIONS: IntegrationActionView[] = [
  { name: "list_issues", label: "List issues", effect: "reads", enabled: true, rule: "ask" },
  { name: "create_issue", label: "Create issue", effect: "changes", enabled: true, rule: "ask" },
  { name: "delete_issue", label: "Delete issue", effect: "changes", enabled: true, rule: "ask" },
];

const TRACKER: IntegrationView = {
  id: "mcp-tracker",
  kind: "mcp",
  name: "Tracker",
  account: null,
  runs: "npx -y tracker-mcp",
  runsAt: { kind: "program" },
  runsRevision: "3f9c".repeat(16),
  health: "ok",
  paused: false,
  actions: ACTIONS,
};

const withRule = (view: IntegrationsView, action: string, allowed: boolean): IntegrationsView => ({
  ...view,
  integrations: view.integrations.map((row) => ({
    ...row,
    actions: row.actions.map((entry) =>
      entry.name === action ? { ...entry, rule: allowed ? "allow" : "ask" } : entry,
    ),
  })),
});

test("a rule press shows its rule before the home answers, and only the newest press decides", async () => {
  await openSize();
  const bridge = fakeBridge(freshHome());
  let view: IntegrationsView = {
    integrations: [TRACKER],
    addable: [{ kind: "mcp", name: "MCP server" }],
  };
  bridge.answer("inf:integrations:list", () => view);
  bridge.answer("inf:integrations:places", () => ({ places: [], tasks: [] }));
  // Each press waits here until the test answers it as the home would: the
  // home pushes its new view, then answers the request with it.
  const waiting: { answer: (refusal?: Error) => void }[] = [];
  bridge.answer(
    "inf:integrations:rule",
    (_id, action, allowed) =>
      new Promise<IntegrationsView>((resolve, reject) => {
        waiting.push({
          answer: (refusal) => {
            if (refusal) return reject(refusal);
            view = withRule(view, action, allowed);
            // Two copies, as the push and the reply each cross the bridge on their own.
            bridge.push("inf:integrations", structuredClone(view));
            resolve(structuredClone(view));
          },
        });
      }),
  );
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "Integrations", exact: true }));
  await userEvent.click(
    page.elementLocator(
      document.querySelector('[data-integration-toggle="mcp-tracker"]') as HTMLElement,
    ),
  );
  // The rule a button shows, as its data hook names it, and the number of
  // places reads the window has sent: it reads them again on each new view.
  const rule = (action: string) =>
    document.querySelector<HTMLElement>(
      `[data-integration-action="${action}"] .fm-integration-rule`,
    )?.dataset.integrationRule;
  const placesReads = () => bridge.requests("inf:integrations:places").length;
  await expect.poll(() => rule("create_issue")).toBe("ask");

  // Pressed, it reads Always allowed while the home still works on it.
  await userEvent.click(page.getByRole("button", { name: "Create issue: Asks you" }));
  await expect.poll(() => rule("create_issue")).toBe("allow");
  await expect
    .element(page.getByRole("button", { name: "Create issue: Always allowed" }))
    .toBeVisible();
  expect(bridge.requests("inf:integrations:rule")).toEqual([
    ["mcp-tracker", "create_issue", true, TRACKER.runsRevision],
  ]);
  expect(waiting).toHaveLength(1);

  // Pressed again before the first answer, it reads Asks you, and the first
  // answer's push and reply, which hold Always allowed, do not flip it back.
  await userEvent.click(page.getByRole("button", { name: "Create issue: Always allowed" }));
  await expect.poll(() => rule("create_issue")).toBe("ask");
  let reads = placesReads();
  waiting[0]?.answer();
  await expect.poll(placesReads).toBeGreaterThan(reads);
  expect(rule("create_issue")).toBe("ask");
  reads = placesReads();
  waiting[1]?.answer();
  await expect.poll(placesReads).toBeGreaterThan(reads);
  expect(rule("create_issue")).toBe("ask");

  // A press the home refuses goes back to the rule it holds, and says why.
  await userEvent.click(page.getByRole("button", { name: "Delete issue: Asks you" }));
  await expect.poll(() => rule("delete_issue")).toBe("allow");
  waiting[2]?.answer(new Error(integrationsMcpGrantStale()));
  await expect.poll(() => rule("delete_issue")).toBe("ask");
  await expect.element(page.getByText(integrationsMcpGrantStale())).toBeVisible();
  expect(rule("list_issues")).toBe("ask");
  expect(bridge.requests("inf:integrations:rule")).toHaveLength(3);
});
