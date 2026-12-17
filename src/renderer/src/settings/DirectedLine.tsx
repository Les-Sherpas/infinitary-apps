import * as m from "@shared/i18n/messages.generated";
import type { ComputerDirected } from "@shared/placement";

/**
 * What the standing directions said of one computer on its Devices row
 * (docs/helper.md, "Which computer a new task starts on"): the newest
 * computer answer that named a direction, quoting it. None while no answer
 * named one, or once that answer stopped holding.
 */
export function DirectedLine({
  directions,
  computerId,
}: {
  directions: readonly ComputerDirected[] | undefined;
  computerId: string | null;
}) {
  const line = directions?.find((row) => row.computerId === computerId);
  if (!line) return null;
  const params = { direction: line.direction };
  return (
    <span className="fm-devices-summary" data-device-directed={line.says}>
      {line.says === "use"
        ? m.settingsDevicesDirectedUse(params)
        : line.says === "avoid"
          ? m.settingsDevicesDirectedAvoid(params)
          : m.settingsDevicesDirectedNotNow(params)}
    </span>
  );
}
