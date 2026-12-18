import * as m from "@shared/i18n/messages.generated";
import type { IntegrationEffect } from "@shared/integrations";
import type { IntegrationYeses } from "../yeses/integrationYeses";
import type { IntegrationActionSpec } from "./binding";
import type { IntegrationRow } from "./connectionNames";
import { checkGrant } from "./connectionRows";
import { pressSets } from "./groupRules";
import { chooseAsksAll } from "./placeAsks";
import { writeRules } from "./ruleWrites";
import { IntegrationRefusal } from "./serviceTypes";
import type { IntegrationSettingsStore } from "./store";

/**
 * The captain's presses on a connection's rules in Settings: one action's
 * own rule or switch, and one group line (docs/integrations.md, "The rules"
 * and "Group rules"). Each writes the approvals and rule marks through
 * `writeRules`, once however many actions it sets.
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
  writeRules(store, row.ref, [spec], allowed);
  if (allowed) chooseAsksAll(store, row, [spec], false);
  yeses.setApart(row.ref, spec.name);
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
  writeRules(store, row.ref, specs, allowed);
  if (allowed) chooseAsksAll(store, row, specs, false);
  yeses.pressGroup(row.ref, row.connection.actions, effect, allowed);
}
