import { randomBytes } from "node:crypto";
import type { Fence } from "@shared/outsideData";
import type { IntegrationCaller } from "./binding";
import type { IntegrationRow as Row } from "./connectionNames";
import { FIRSTMATE_READER } from "./outsideReads";
import type { IntegrationsServiceOptions } from "./serviceTypes";

/** A fence's random value: 64 bits, which nobody who wrote the fenced words could guess. */
const FENCE_VALUE_BYTES = 8;

/**
 * The label a row's words are kept under for a while, noted against the
 * conversation that reads them so they go when due: a connection's own
 * label that declares its days (X's), or the binding's label for a row
 * with none of its own (Google's). Undefined for words kept no days.
 */
export function keptLabelOf(row: Row): string | undefined {
  if (row.connection.fence) return row.connection.kept ? row.connection.fence : undefined;
  return row.binding.fence;
}

/**
 * A fresh fence for one answer or summary of a kind whose words anyone
 * can write (`IntegrationBinding.fence`): a random value nobody who wrote
 * them could know, and the moment they were read, noted against the
 * conversation that receives them so they go when due (`OutsideReads`).
 * A connection's own fence that keeps no days is not `noted`: its reads
 * never tie a reader to another kind's deletion.
 */
export function freshFence(
  options: Pick<IntegrationsServiceOptions, "now" | "reads" | "panelReads">,
  label: string,
  reader: IntegrationCaller,
  noted = true,
): Fence {
  const at = (options.now ?? Date.now)();
  if (noted) {
    if (reader.kind === "panel") options.panelReads?.(reader.panel.key, label, at);
    else options.reads?.note(reader.kind === "task" ? reader.taskId : FIRSTMATE_READER, at);
  }
  return { label, value: randomBytes(FENCE_VALUE_BYTES).toString("hex"), at };
}
