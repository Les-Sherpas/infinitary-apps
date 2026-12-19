import {
  BOARD_DELIVERY_FIELDS,
  LIVE_ONLY_DELIVERY_FIELDS,
  type TaskDeliveryView,
} from "@shared/tasks";
import { reviewCoversHead, reviewSameFilesAt } from "../orchestrator/reviewCarry";
import type { TaskDelivery } from "../storage/taskRecords";
import { DELIVERY_WORDS } from "./boardRecords";

type ShownDelivery = TaskDelivery & { reviewCovers?: boolean; reviewSameFiles?: boolean };

/**
 * A task's delivery as its record's read sends it (INF-3908): the saved
 * delivery without what no view draws from it. The change stories, the live
 * validation record and the check repair record are the largest parts of a
 * long record's delivery - 18.7 MB of a 21.5 MB board on a record of 7,376
 * tasks - and every view that shows them reads them another way: a task's
 * record draws its validation from `liveValidation` on its own read
 * (`liveValidationSummary`), and a change's story rides its merge card.
 * The private closure snapshot is served through Details' policies.
 */
export function deliveryViewOf(delivery: TaskDelivery | null | undefined): ShownDelivery | null {
  if (!delivery) return null;
  // Copied by key, never read: a lean board row reads these words from the
  // saved record when they are read (`boardRecords.ts`).
  const view: Record<string, unknown> = {};
  for (const field of Object.keys(delivery))
    if (!LEFT_OUT.has(field)) view[field] = delivery[field as keyof TaskDelivery];
  const shown = view as ShownDelivery;
  // Whether a pass covers the version on offer, so a screen that shows
  // "passed" can say when it covers only an earlier one (INF-3141).
  if (shown.reviewVerdict === "pass" && shown.reviewSha && shown.headSha) {
    shown.reviewCovers = reviewCoversHead(shown, shown.headSha);
    if (reviewSameFilesAt(shown, shown.headSha)) shown.reviewSameFiles = true;
  }
  return shown;
}

const LEFT_OUT: ReadonlySet<string> = new Set(DELIVERY_WORDS);

/**
 * A Tasks row's delivery (`board-rows-slim`): only `BOARD_DELIVERY_FIELDS`
 * of what the record's read sends. Everything else a delivery keeps -
 * evidence, review lines, check records, the captain's steps with their
 * terminal commands - stays off the board, every push of it and each view's
 * copy, and the record's read still carries it. Closed work's row also
 * leaves off `LIVE_ONLY_DELIVERY_FIELDS`.
 */
export function boardDeliveryOf(
  delivery: TaskDelivery | null | undefined,
  closed: boolean,
): TaskDeliveryView | null {
  const shown = deliveryViewOf(delivery);
  if (!shown) return null;
  const row: Partial<Record<keyof TaskDeliveryView, unknown>> = {};
  const liveOnly: readonly string[] = LIVE_ONLY_DELIVERY_FIELDS;
  for (const field of BOARD_DELIVERY_FIELDS)
    if (shown[field] !== undefined && !(closed && liveOnly.includes(field)))
      row[field] = shown[field];
  return row as TaskDeliveryView;
}
