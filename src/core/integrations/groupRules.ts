import type { IntegrationEffect, IntegrationGroupEffect } from "@shared/integrations";
import type { IntegrationActionSpec } from "./binding";
import type { IntegrationGroupRule } from "./store";

/**
 * Group rules (docs/integrations.md, "Group rules"): one press on a
 * connection's Reads or Changes line sets every action of that effect the
 * place does not mark destructive, and leaves a standing rule that a tool
 * the place adds later takes (the captain's answer "Yes: it takes its
 * group's rule at once"). Every action keeps its own rule: a tool the
 * connection listed at a press, or that a press on its own rule set since,
 * is known, and a known tool never follows the group, so rewording it or
 * setting it apart asks as before.
 */

/** Whether an action belongs to the actions a group press sets. */
export function pressSets(spec: IntegrationActionSpec, effect: IntegrationEffect): boolean {
  return spec.effect === effect && !spec.destructive;
}

/**
 * Whether the connection's standing group rule lets this action go: its
 * group is set to Always allowed, the place does not mark it destructive,
 * a send never, and the connection did not list it at a press nor did a
 * press on its own rule set it.
 */
export function groupFollows(
  rule: IntegrationGroupRule | undefined,
  spec: IntegrationActionSpec,
): boolean {
  if (!rule || spec.effect === "sends" || spec.destructive) return false;
  return rule.allow.includes(spec.effect) && !rule.known.includes(spec.name);
}

/**
 * The standing rule after a group press: every action the connection lists
 * now becomes known, and the effect joins or leaves the allowed groups;
 * undefined once no group is allowed, since then no tool follows any.
 */
export function afterGroupPress(
  rule: IntegrationGroupRule | undefined,
  actions: readonly IntegrationActionSpec[],
  effect: IntegrationEffect,
  allowed: boolean,
  at: number,
): IntegrationGroupRule | undefined {
  const allow = (rule?.allow ?? []).filter((kept) => kept !== effect);
  if (allowed && effect !== "sends") allow.push(effect as IntegrationGroupEffect);
  if (allow.length === 0) return undefined;
  const known = new Set(rule?.known ?? []);
  for (const spec of actions) known.add(spec.name);
  return { allow: allow.sort(), known: [...known].sort(), at };
}

/**
 * The standing rule after a press on one action's own rule: the action
 * becomes known, so its own rule decides from then on. Unchanged where no
 * group rule stands or it is known already.
 */
export function afterActionPress(
  rule: IntegrationGroupRule | undefined,
  name: string,
): IntegrationGroupRule | undefined {
  if (!rule || rule.known.includes(name)) return rule;
  return { ...rule, known: [...rule.known, name].sort() };
}
