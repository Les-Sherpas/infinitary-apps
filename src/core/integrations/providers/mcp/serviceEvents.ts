import { isSlackAddress } from "@shared/slack";
import { isXAddress } from "@shared/x";
import type { CustomNetworkMode } from "../../../pi/customApiPolicy";
import type { IntegrationLook } from "../../binding";
import type { McpKnownService } from "./mcpActions";
import type { McpIntegrationOptions } from "./mcpIntegrationOptions";
import { parseRuns } from "./runs";
import { isSlackEvent, slackApiReach, slackEventLooks } from "./slackEvents";
import type { McpSavedServer } from "./store";
import { isXEvent, type XLookOptions, xApiReach, xEventLooks } from "./xEvents";
import type { xCredits } from "./xRow";

/** The service a server's address is, when the binding knows it by that address. */
export function serviceOf(server: Pick<McpSavedServer, "runs">): McpKnownService | undefined {
  try {
    const runs = parseRuns(server.runs);
    if (runs.kind !== "address") return undefined;
    return isSlackAddress(runs.url) ? "slack" : isXAddress(runs.url) ? "x" : undefined;
  } catch {
    return undefined;
  }
}

export type ServiceLookWays = Pick<
  XLookOptions,
  "now" | "name" | "signedOut" | "account" | "auth"
> & {
  network: (id: string) => CustomNetworkMode;
  credits: ReturnType<typeof xCredits>;
};

/**
 * The events a known service tells through its own API rather than MCP
 * (docs/integrations.md, "Slack's events" and "X's events"). The answer is
 * undefined for an event the service's own looks do not own, which the
 * binding then looks for over MCP.
 */
export function serviceEventLooks(
  options: Pick<McpIntegrationOptions, "slackReach" | "xReach" | "resolve">,
  ways: ServiceLookWays,
) {
  const slack = slackEventLooks(ways.now, ways.name, ways.signedOut, {
    reach: slackApiReach(options.slackReach, ways.network, options.resolve),
    auth: ways.auth,
  });
  const x = xEventLooks({
    now: ways.now,
    name: ways.name,
    signedOut: ways.signedOut,
    account: ways.account,
    auth: ways.auth,
    reach: xApiReach(options.xReach, ways.network, options.resolve),
    ranOut: (id) => ways.credits.ranOut(id, ways.name(id)).text,
    through: ways.credits.through,
  });
  return (
    server: Pick<McpSavedServer, "runs">,
    id: string,
    event: string,
    cursor: string | null,
    filter?: Record<string, string>,
  ): Promise<IntegrationLook> | undefined => {
    const service = serviceOf(server);
    if (service === "slack" && isSlackEvent(event)) return slack.look(id, event, cursor, filter);
    if (service === "x" && isXEvent(event)) return x.look(id, event, cursor, filter);
    return undefined;
  };
}
