import { randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationEffect } from "@shared/integrations";
import { actionSignature, type IntegrationYeses } from "../yeses/integrationYeses";
import type { IntegrationActionSpec } from "./binding";
import type { IntegrationRow } from "./connectionNames";
import { checkGrant } from "./connectionRows";
import { pressSets } from "./groupRules";
import { chooseAsksAll } from "./placeAsks";
import { IntegrationRefusal } from "./serviceTypes";
import type { IntegrationSettingsStore } from "./store";

/**
 * The captain's presses on a connection's rules in Settings, each the sole
 * writer of the approvals and rule marks it touches: one action's own rule
 * or switch, and one group line (docs/integrations.md, "The rules" and
 * "Group rules").
 */

/**
 * One action's own rule: its approval bound to its words now, a place's
 * own question chosen off when allowed, and the action set apart from its
 * group's standing rule. Any change of the rule or the switch ends Allow
 * for the rest of this task (INF-2993).
 */
export function grantRule(
  store: IntegrationSettingsStore,
  yeses: IntegrationYeses,
  row: IntegrationRow,
  spec: IntegrationActionSpec,
  allowed: boolean,
): void {
  writeGrants(store, row, [spec], allowed);
  if (allowed) chooseAsksAll(store, row, [spec], false);
  yeses.setApart(row.ref, spec.name);
  renewMarks(store, row, [spec]);
}

/**
 * One press on a group line: every action of `effect` the place does not
 * mark destructive, those set apart included, takes the rule, and the
 * standing rule a tool the place adds later takes is kept. A send's group
 * takes Asks you only. Each file is written once, however many actions.
 */
export function pressGroup(
  store: IntegrationSettingsStore,
  yeses: IntegrationYeses,
  row: IntegrationRow,
  press: { effect: IntegrationEffect; allowed: boolean; expected?: string; name: string },
): void {
  const { effect, allowed } = press;
  if (allowed && effect === "sends") throw new IntegrationRefusal(m.integrationsGroupSendsAsk());
  if (allowed) checkGrant(row, press.expected);
  const specs = row.connection.actions.filter((spec) => pressSets(spec, effect));
  if (specs.length === 0)
    throw new IntegrationRefusal(m.integrationsGroupNone({ name: press.name }));
  // Kept before the grants go, so no reading between them finds the place asking.
  if (!allowed) chooseAsksAll(store, row, specs, true);
  writeGrants(store, row, specs, allowed);
  if (allowed) chooseAsksAll(store, row, specs, false);
  yeses.pressGroup(row.ref, row.connection.actions, effect, allowed);
  renewMarks(store, row, specs);
}

/** The approvals of these actions, each bound to its words now when allowed, in one write. */
function writeGrants(
  store: IntegrationSettingsStore,
  row: IntegrationRow,
  specs: readonly IntegrationActionSpec[],
  allowed: boolean,
): void {
  const all = store.approvals();
  const actions = all[row.ref] ?? {};
  for (const spec of specs)
    if (allowed) actions[spec.name] = actionSignature(spec);
    else delete actions[spec.name];
  if (Object.keys(actions).length) all[row.ref] = actions;
  else delete all[row.ref];
  store.writeApprovals(all);
}

/** A fresh rule mark on each action, which ends any yes kept under the old one, in one write. */
function renewMarks(
  store: IntegrationSettingsStore,
  row: IntegrationRow,
  specs: readonly IntegrationActionSpec[],
): void {
  const marks = store.ruleMarks();
  const fresh = { ...(marks[row.ref] ?? {}) };
  for (const spec of specs) fresh[spec.name] = randomUUID();
  marks[row.ref] = fresh;
  store.writeRuleMarks(marks);
}
