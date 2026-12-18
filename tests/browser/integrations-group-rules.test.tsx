import type {
  IntegrationActionView,
  IntegrationsView,
  IntegrationView,
} from "@shared/integrations";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { RECORDS, toolName, toolTitle, VERBS } from "../helpers/trackerTools";
import { type FakeBridge, fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * Settings → Integrations' group lines (docs/integrations.md, "Group rules";
 * the request for bulk controls on an MCP server with about 280 actions):
 * every group line and its rule are reached and pressed from the keyboard,
 * Find an action narrows what shows but a press still names the whole group,
 * a group of one draws as its action, and a view of a home without the change
 * draws each action on its own line as before.
 */

const REVISION = "a".repeat(64);

function actions(records: readonly string[]): IntegrationActionView[] {
  return records.flatMap((record) =>
    VERBS.map((verb) => ({
      name: toolName(verb, record),
      label: toolTitle(verb, record),
      effect: verb === "list" || verb === "get" ? ("reads" as const) : ("changes" as const),
      ...(verb === "delete" ? { destructive: true as const } : {}),
      enabled: true,
      rule: "ask" as const,
    })),
  );
}

function tracker(
  list: IntegrationActionView[],
  groupRules?: ("reads" | "changes")[],
): IntegrationView {
  return {
    id: "mcp-tracker",
    kind: "mcp",
    name: "Tracker",
    account: null,
    runs: "npx tracker-mcp",
    runsAt: { kind: "program" },
    runsRevision: REVISION,
    health: "ok",
    paused: false,
    ...(groupRules ? { groupRules } : {}),
    actions: list,
  } as IntegrationView;
}

/**
 * One window for the file, as the browser layer opens one per file: each
 * test pushes its connection's view, then opens its row.
 */
let shared: { bridge: FakeBridge; show: (row: IntegrationView | null) => void } | undefined;

async function settingsOn(row: IntegrationView) {
  if (!shared) {
    await openSize();
    const bridge = fakeBridge(freshHome());
    let view: IntegrationsView = {
      integrations: [row],
      addable: [{ kind: "mcp", name: "MCP server" }],
    };
    bridge.answer("inf:integrations:list", () => view);
    // The home sets the group's actions it does not mark destructive and answers the view.
    bridge.answer("inf:integrations:group-rule", (_id, effect, allowed) => {
      const now = view.integrations[0] as IntegrationView;
      view = {
        ...view,
        integrations: [
          {
            ...now,
            actions: now.actions.map((action) =>
              action.effect === effect && !action.destructive
                ? { ...action, rule: allowed ? "allow" : "ask" }
                : action,
            ),
          },
        ],
      };
      return view;
    });
    await openWindow(bridge);
    await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
    await userEvent.click(page.getByRole("tab", { name: "Integrations", exact: true }));
    shared = {
      bridge,
      show: (next) => {
        view = { ...view, integrations: next ? [next] : [] };
        bridge.push("inf:integrations", view);
      },
    };
  }
  // An empty list first unmounts the row, so each test starts from its own view's folding.
  shared.show(null);
  await expect
    .poll(() => document.querySelector('[data-integration-toggle="mcp-tracker"]'))
    .toBeNull();
  shared.show(row);
  const sent = shared.bridge.requests("inf:integrations:group-rule").length;
  await expect
    .poll(() => document.querySelector('[data-integration-toggle="mcp-tracker"]'))
    .not.toBeNull();
  const head = document.querySelector('[data-integration-toggle="mcp-tracker"]') as HTMLElement;
  if (head.getAttribute("aria-expanded") !== "true")
    await userEvent.click(page.elementLocator(head));
  const bridge = shared.bridge;
  return { requests: () => bridge.requests("inf:integrations:group-rule").slice(sent) };
}

test("reaches a folded group, opens it and sets the whole group from the keyboard", async () => {
  const f = await settingsOn(tracker(actions(RECORDS.slice(0, 10)), []));
  const find = page.getByRole("textbox", { name: "Find an action" });
  await expect.element(find).toBeVisible();
  // More than forty actions: the groups start folded.
  const reads = page.elementLocator(
    document.querySelector('[data-integration-group-toggle="reads"]') as HTMLElement,
  );
  await expect.element(reads).toHaveAttribute("aria-expanded", "false");
  expect(document.querySelector('[data-integration-action="list_issues"]')).toBeNull();

  (find.element() as HTMLElement).focus();
  await userEvent.tab();
  expect(document.activeElement).toBe(reads.element());
  await userEvent.keyboard("{Enter}");
  await expect.element(reads).toHaveAttribute("aria-expanded", "true");
  await expect.element(page.getByText("List issues", { exact: true })).toBeVisible();

  await userEvent.tab();
  const rule = page.getByRole("button", { name: "Reads: Asks you" });
  expect(document.activeElement).toBe(rule.element());
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => f.requests()).toEqual([["mcp-tracker", "reads", true, REVISION]]);
  await expect.element(page.getByRole("button", { name: "Reads: Always allowed" })).toBeVisible();
});

test("narrows every group with Find an action, and a press still sets the whole group", async () => {
  const f = await settingsOn(tracker(actions(RECORDS.slice(0, 10)), []));
  await userEvent.fill(page.getByRole("textbox", { name: "Find an action" }), "issue");
  const shown = () =>
    [...document.querySelectorAll("[data-integration-action]")].map((li) =>
      li.getAttribute("data-integration-action"),
    );
  await expect
    .poll(shown)
    .toEqual(["list_issues", "get_issue", "create_issue", "update_issue", "delete_issue"]);
  // The server marks delete destructive, so the Changes line counts it as keeping its own rule.
  await expect.element(page.getByText("10 destructive keep their own rule")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Changes: Asks you" }));
  await expect.poll(() => f.requests()).toEqual([["mcp-tracker", "changes", true, REVISION]]);
  await userEvent.fill(page.getByRole("textbox", { name: "Find an action" }), "no such tool");
  await expect.element(page.getByText("No action matches.")).toBeVisible();
});

test("reads Mixed when one action differs, and a press on Mixed allows the group", async () => {
  const list = actions(RECORDS.slice(0, 2)).map((action) =>
    action.effect === "reads" && action.name !== "get_issue"
      ? { ...action, rule: "allow" as const }
      : action,
  );
  const f = await settingsOn(tracker(list, ["reads"]));
  // Ten actions: every group starts open, and Find an action shows since a group holds several.
  await expect.element(page.getByText("Get issue", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("textbox", { name: "Find an action" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Reads: Mixed: 3 of 4 allowed" }));
  await expect.poll(() => f.requests()).toEqual([["mcp-tracker", "reads", true, REVISION]]);
});

test("draws a group of one as its action alone", async () => {
  const list = [
    ...actions(RECORDS.slice(0, 1)),
    {
      name: "send_digest",
      label: "Send digest",
      effect: "sends" as const,
      enabled: true,
      rule: "ask" as const,
    },
  ];
  await settingsOn(tracker(list, []));
  await expect.element(page.getByText("Send digest", { exact: true })).toBeVisible();
  expect(document.querySelector('[data-integration-group="sends"]')).toBeNull();
  expect(document.querySelector('[data-integration-group="reads"]')).not.toBeNull();
});

test("draws each action on its own line for a home without group rules", async () => {
  await settingsOn(tracker(actions(RECORDS.slice(0, 10))));
  await expect.element(page.getByText("List issues", { exact: true })).toBeVisible();
  expect(document.querySelector("[data-integration-group]")).toBeNull();
  expect(document.querySelector("[data-integration-find]")).toBeNull();
  expect(document.querySelectorAll("[data-integration-action]")).toHaveLength(50);
});

test("offers the Sends line Asks you only", async () => {
  const send = (name: string, label: string, rule: "ask" | "allow") => ({
    name,
    label,
    effect: "sends" as const,
    enabled: true,
    rule,
  });
  const f = await settingsOn(
    tracker(
      [send("send_digest", "Send digest", "allow"), send("send_reply", "Send reply", "ask")],
      [],
    ),
  );
  await userEvent.click(page.getByRole("button", { name: "Sends: Mixed: 1 of 2 allowed" }));
  await expect.poll(() => f.requests()).toEqual([["mcp-tracker", "sends", false, REVISION]]);
  await expect.element(page.getByRole("button", { name: "Sends: Asks you" })).toBeVisible();
  // Every send asks: the line offers no press toward Always allowed.
  await expect
    .element(page.getByRole("button", { name: "Sends: Asks you" }))
    .toHaveAttribute("aria-disabled", "true");
  expect(f.requests()).toHaveLength(1);
});

// The captain's answer on the review of group rules: a line shows the rule a tool the server adds takes.
test("names a standing Always allowed on its group's line while every action there asks", async () => {
  await settingsOn(tracker(actions(RECORDS.slice(0, 2)), ["changes"]));
  const changes = document.querySelector('[data-integration-group="changes"]') as HTMLElement;
  await expect
    .element(page.elementLocator(changes))
    .toHaveTextContent("Added later: Always allowed");
  await expect.element(page.getByRole("button", { name: "Changes: Asks you" })).toBeVisible();
  const reads = document.querySelector('[data-integration-group="reads"]') as HTMLElement;
  expect(reads.textContent).not.toContain("Added later");
});

test("names a group of one's standing Always allowed under its only action", async () => {
  const list = actions(RECORDS.slice(0, 1)).filter((action) => action.effect !== "changes");
  list.push({
    name: "update_issue",
    label: "Update issue",
    effect: "changes",
    enabled: true,
    rule: "ask",
  });
  await settingsOn(tracker(list, ["changes"]));
  await expect.element(page.getByText("Update issue", { exact: true })).toBeVisible();
  expect(document.querySelector('[data-integration-group="changes"]')).toBeNull();
  const line = document.querySelector('[data-integration-group-added-later="changes"]');
  expect(line?.textContent).toBe("Added later: Always allowed");
  expect(line?.previousElementSibling?.getAttribute("data-integration-action")).toBe(
    "update_issue",
  );
});
