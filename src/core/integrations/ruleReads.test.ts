import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { IntegrationsView } from "../../shared/integrations";
import { IntegrationSettingsStore, IntegrationsService } from ".";
import type { IntegrationActionSpec, IntegrationBinding } from "./binding";

/**
 * A person whose MCP server lists about 280 actions found each rule click in
 * Settings -> Integrations froze the app: every action of the view read and
 * parsed the rule files again. A view's reads stay the same, and a click
 * builds one view, the one it pushes, however many actions the server lists.
 */

const RECORDS = ["issue", "project", "comment", "label", "milestone", "sprint", "board", "epic"];

/** A work tracker's tools: per kind of record, list and get read, create, update and delete change. */
function trackerActions(): IntegrationActionSpec[] {
  return RECORDS.flatMap((record) =>
    (["list", "get", "create", "update", "delete"] as const).map((verb) => ({
      name: `${verb}_${record}${verb === "list" ? "s" : ""}`,
      label: `${verb[0]?.toUpperCase()}${verb.slice(1)} ${record}${verb === "list" ? "s" : ""}`,
      effect: verb === "list" || verb === "get" ? ("reads" as const) : ("changes" as const),
      description: `${verb} a ${record} in the tracker's workspace.`,
      input: verb === "list" ? z.strictObject({}) : z.strictObject({ id: z.string() }),
    })),
  );
}

function tracker() {
  const store = new IntegrationSettingsStore(scratchDir("infinitary-rule-reads-"));
  const actions = trackerActions();
  const binding: IntegrationBinding = {
    kind: "mcp",
    many: true,
    connections: () => [
      { id: "mcp-tracker", name: "Tracker", account: "sam", health: "ok", actions },
    ],
    check: async () => {},
    remove: () => {},
    call: async () => ({ text: "" }),
  };
  const pushed: IntegrationsView[] = [];
  const service = new IntegrationsService({
    bindings: [binding],
    store,
    push: (view) => pushed.push(view),
  });
  return { store, service, pushed, actions };
}

describe("a Settings view of a connection with many actions", () => {
  it("reads the rule approvals and the places' keeps a fixed number of times, not once per action", () => {
    const { store, service, actions } = tracker();
    service.setRule("mcp-tracker", "create_issue", true);
    const approvals = vi.spyOn(store, "approvals");
    const keeps = vi.spyOn(store, "placeKeeps");

    const view = service.view();

    expect(view.integrations[0]?.actions).toHaveLength(actions.length);
    expect(
      view.integrations[0]?.actions.filter((a) => a.rule === "allow").map((a) => a.name),
    ).toEqual(["create_issue"]);
    // Each file is read once to tidy it against the connections listed now, and once to draw every rule.
    expect(approvals).toHaveBeenCalledTimes(2);
    expect(keeps).toHaveBeenCalledTimes(2);
  });

  it("answers a rule click with the one view it pushed", () => {
    const { service, pushed } = tracker();

    const answer = service.setRule("mcp-tracker", "delete_board", true);

    expect(pushed).toHaveLength(1);
    expect(answer).toBe(pushed[0]);
    expect(answer.integrations[0]?.actions.find((a) => a.name === "delete_board")?.rule).toBe(
      "allow",
    );
  });
});
