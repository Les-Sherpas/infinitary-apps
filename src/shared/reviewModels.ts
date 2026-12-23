import { z } from "zod";
import type { CardAction } from "./cards";
import type { MessageName } from "./i18n/messages.generated";
import { slotSchema } from "./modelSlots";
import { type SwitchMiss, switchMissSchema } from "./modelSwitch";

export { type ReviewModelPick, reviewModelPickSchema } from "./reviewModelPick";

/**
 * The model menu on a card's review buttons (docs/delivery-rigor.md,
 * "Choosing the model that reviews"): Critique on a ready plan card and
 * Review carefully on a merge card. A pick sets the model on the button and
 * starts nothing; the button's press carries it. Nothing picked is Auto,
 * the app's own choice as before.
 */

/** The contract change that adds the menu (`src/shared/contract-changes/review-model-menu.md`). */
export const REVIEW_MODEL_MENU = "review-model-menu";

/**
 * Whether a card action draws a model menu: the two host-only review
 * buttons, Critique (`critique`) and Review carefully (`care: "reviewed"`).
 * No agent declares either, so no agent can add a menu.
 */
export function hasModelMenu(action: Pick<CardAction, "critique" | "care">): boolean {
  return action.critique === true || action.care === "reviewed";
}

/** Whose model a menu row is: the planner's on Critique, the builder's on Review carefully. */
export const reviewModelTagSchema = z.enum(["planned", "built"]);
export type ReviewModelTag = z.infer<typeof reviewModelTagSchema>;

/** One model in a level of the menu, by its `provider/id` key and Settings names. */
export const reviewModelSchema = z.object({
  key: z.string().min(1),
  name: z.string(),
  provider: z.string(),
  miss: switchMissSchema.optional(),
  tag: reviewModelTagSchema.optional(),
});
export type ReviewModel = z.infer<typeof reviewModelSchema>;

/**
 * One Difficulty level of the menu: the model the app would pick there now
 * (`auto`, absent when none can take the run; `direction` when a standing
 * direction decided it), then each model placed there.
 */
export const reviewModelLevelSchema = z.object({
  level: slotSchema,
  auto: z
    .object({ key: z.string().min(1), name: z.string(), direction: z.literal(true).optional() })
    .optional(),
  models: z.array(reviewModelSchema),
});
export type ReviewModelLevel = z.infer<typeof reviewModelLevelSchema>;

/** What a review button's menu lists (`inf:cards:review-models`), strongest level first; a card that offers none answers why. */
export const reviewModelsSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), levels: z.array(reviewModelLevelSchema) }),
  z.object({ ok: z.literal(false), text: z.string().min(1) }),
]);
export type ReviewModels = z.infer<typeof reviewModelsSchema>;

/** Why a model cannot take the run, as the record's model menu words it; one owner for every surface. */
export const SWITCH_MISS_MESSAGES = {
  provider: "recordModelMenuMissProvider",
  unserved: "recordModelMenuMissUnserved",
  kept: "recordModelMenuMissKept",
  unplaced: "recordModelMenuMissUnplaced",
  spent: "recordModelMenuMissSpent",
  pictures: "recordModelMenuMissPictures",
  context: "recordModelMenuMissContext",
} as const satisfies Record<SwitchMiss, MessageName>;
