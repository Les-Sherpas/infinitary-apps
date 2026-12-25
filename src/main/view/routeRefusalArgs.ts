import { contractChange, listsChange } from "@core/connection/contractChanges";

/** The `route` step of a refusal's reach (`route-refusal-step.md`). */
export const ROUTE_REFUSAL_STEP = contractChange("route-refusal-step");

/**
 * A setup request as a home can take it: one that does not list the change
 * refuses the option `route`, so it goes without and that home answers no
 * `route` step either.
 */
export function routeRefusalArgsFor(
  channel: string,
  rawArgs: unknown[],
  homeChanges: readonly string[] | null,
): unknown[] {
  if (channel !== "inf:devices:home-at" || listsChange(homeChanges, ROUTE_REFUSAL_STEP)) {
    return rawArgs;
  }
  const options = rawArgs[1];
  if (typeof options !== "object" || options === null) return rawArgs;
  const { route: _, ...rest } = options as Record<string, unknown>;
  return [rawArgs[0], rest, ...rawArgs.slice(2)];
}
