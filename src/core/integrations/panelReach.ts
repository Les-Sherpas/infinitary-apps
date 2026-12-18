import type { IntegrationAnswer, IntegrationCaller, IntegrationLook, PanelCaller } from "./binding";
import type { IntegrationRow as Row } from "./connectionNames";
import type { PanelGrants } from "./panelGrants";
import {
  IntegrationRefusal,
  isIntegrationAnswer,
  type PanelIntegrationsReach,
} from "./serviceTypes";

/** What a panel's reach asks of the integrations service, its one door. */
export type PanelDoor = {
  rows: () => Row[];
  grants: PanelGrants;
  rosterEntry: (row: Row) => Record<string, unknown>;
  show: (name: string) => Record<string, unknown> | IntegrationAnswer;
  call: (
    caller: IntegrationCaller,
    name: string,
    action: string,
    input: unknown,
  ) => Promise<IntegrationAnswer>;
  look: (
    row: Row,
    event: string,
    cursor: string | null,
    caller: IntegrationCaller,
  ) => Promise<IntegrationLook>;
  rowName: (row: Row) => string;
  redact: (text: string) => string;
};

/**
 * One panel's reach (docs/integrations.md, "Panels"): the connections its
 * manifest names, with only the actions and events it names, the same
 * answers every caller gets, and its calls under each action's own rule.
 */
export function panelReach(panel: PanelCaller, door: PanelDoor): PanelIntegrationsReach {
  const caller: IntegrationCaller = { kind: "panel", panel };
  const narrowed = (row: Row, rows: Row[]) => {
    const use = door.grants.entryOf(panel, row, rows);
    return use
      ? { actions: new Set(use.actions ?? []), events: new Set(use.events ?? []) }
      : undefined;
  };
  return {
    list: () => {
      const rows = door.rows();
      return rows.flatMap((row) => {
        const use = narrowed(row, rows);
        if (!use) return [];
        const entry = door.rosterEntry(row);
        return [
          {
            ...entry,
            actions: (entry.actions as { name: string }[]).filter((action) =>
              use.actions.has(action.name),
            ),
            ...(entry.events
              ? { events: (entry.events as string[]).filter((event) => use.events.has(event)) }
              : {}),
          },
        ];
      });
    },
    show: (name) => {
      const rows = door.rows();
      const row = door.grants.find(panel, name, rows);
      if (!("connection" in row)) return row;
      const unnamed = door.grants.refusal(panel, row, rows);
      if (unnamed) return unnamed;
      const use = narrowed(row, rows);
      const shown = door.show(row.ref);
      if (isIntegrationAnswer(shown) || !use) return shown;
      const { keys: _keys, ...rest } = shown;
      return {
        ...rest,
        actions: (shown.actions as { name: string }[]).filter((action) =>
          use.actions.has(action.name),
        ),
        ...(shown.events
          ? {
              events: (shown.events as { name: string; listen?: string }[])
                .filter((event) => use.events.has(event.name))
                .map(({ listen: _listen, ...event }) => event),
            }
          : {}),
      };
    },
    call: (name, action, input) => door.call(caller, name, action, input),
    look: async (name, event, cursor) => {
      const rows = door.rows();
      const row = door.grants.find(panel, name, rows);
      if (!("connection" in row)) return row;
      const unnamed = door.grants.refusal(panel, row, rows, { event });
      if (unnamed) return unnamed;
      const read = (failure: string | null) =>
        panel.reads?.(
          {
            kind: "event",
            integration: row.connection.id,
            place: door.rowName(row),
            event,
          },
          failure,
          (row.connection.events?.find((spec) => spec.name === event)?.every ?? 0) * 60_000,
        );
      try {
        const look = await door.look(row, event, cursor, caller);
        read(null);
        return look;
      } catch (error) {
        // The app's own refusal - paused, removed, no such event - is no failed read.
        if (!(error instanceof IntegrationRefusal))
          read(door.redact(error instanceof Error ? error.message : String(error)));
        return {
          text: door.redact(error instanceof Error ? error.message : String(error)),
          refused: "refused",
        };
      }
    },
    every: (name, event) => {
      const rows = door.rows();
      const row = door.grants.find(panel, name, rows);
      if (!("connection" in row) || door.grants.refusal(panel, row, rows, { event }))
        return undefined;
      return row.connection.events?.find((spec) => spec.name === event)?.every;
    },
  };
}
