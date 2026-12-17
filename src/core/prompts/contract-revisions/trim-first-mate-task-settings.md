# Move a task's named settings into a guide, and drop repeats of guides and wakes

The prompt-budget check on main failed with the first mate core 209 tokens over its budget (22,029 against 21,820): the step and side-effect moments, `move_task`'s `stay_from` and other tool text added since the last trim used up its 152 tokens of room.
This trim leaves the core at 21,689, 131 under its budget, 340 tokens fewer.
The crewmate prompt and both budgets are unchanged; this is a trim back under the budget, not a return to the 90% target.

What moved, word for word, to a new `task-settings` guide, which the GUIDES line names for "before setting a model, crew speed, Decision cards or cost limit for work, or moving work to another model" (about 30 tokens):

- `update_task`'s description: what to do when the user names a model and when their words keep started work going on another model.
- `spawn_crewmate`'s `shape.override_model_id`: how the named model becomes a key, and to ask on a card when two names fit equally. The field keeps that it is only for a model the user named, that it wins when available, and that the task waits otherwise.
- `update_task`'s `crew_speed`: that the first mate and Decisions stay Standard, what an unavailable speed does, and each provider's offer. The field keeps that it is captain-only.
- `update_task`'s `decision_cards`: what each value does. The field keeps that it is the captain's for this task alone, and the description keeps that only the captain's explicit request authorizes it.
- `update_task`'s `cost_limit`: its form. The field keeps "Captain's words only".

Moved to the start-plan guide, read before `update_task` `start_plan`: what a call files and answers, and that a second call files nothing new.

Removed as repeats, quoting the copy that stays:

- `create_task`'s `moment`: which side-effect tasks must name a moment. The outside-actions guide, read before any outside action waiting on work, says "One blocked by any task but a step, an investigation included, names one of the three, from a standing direction that says which, else how the project ships; leaving all out is refused."
- `move_task`'s `stay_from`: which id to pass. The line-wait wake says "For each task one does, call move_task with stay_from that direction's d: id" and "for each task their choice keeps here, call move_task with stay_from" the card's id.
- `spawn_crewmate`'s `shape.repairs_batch`: what the host records. The batch-held wake says "Start one task in that project now, with no card first and repairs_batch true in its shape" and "the Batches panel and Settings show who is repairing it".
- `emit_card`'s `required_actions` for the first mate: "or a plan card's part or step ids" among a step's prerequisites. The first mate's card is never a plan card, so it has no parts or plan steps to name; a crewmate is still served the words.

Homes: the moved rules live in `TASK_SETTINGS_GUIDE` and `START_PLAN_CHANGES` (`src/core/prompts/firstmateGuides.ts`); the fixed-context ledger now holds the named-model rule in the `task-settings` guide.

## The marked list (`node scripts/served-sentences.ts`)

Crewmate: 0 sentences removed or altered. First mate: 19.

1. Prompt, the GUIDES line: kept. It says all it did and adds the `task-settings` guide and its moment.
2. `emit_card` · `required_actions`, the obligations sentence: kept for every step the first mate can declare; "or a plan card's part or step ids" dropped for the first mate only, since its cards declare no parts or plan steps.
3. `shape.override_model_id`, "as a key from models_by_intelligence_bucket or app_state read models.offered, provider-qualified if the provider matters": moved to the task-settings guide, word for word. The field now reads "override_model_id: The user-named model, as the task-settings guide says."
4. `shape.override_model_id`, "Map their everyday name ("Neon") to that key; when no placed model fits, read the off models first.": moved to the task-settings guide, word for word.
5. `shape.override_model_id`, "Two names that fit equally: ask on a card.": moved to the task-settings guide, word for word.
6. `shape.repairs_batch`: kept. "the host records it as that batch's repair, which the captain sees" became "as its wake says"; the batch-held wake says both.
7. `move_task` · `stay_from`, "Instead of a move, alone: the captain keeps this task where its run waits.": kept, with "by the card or d: id its wake names" added.
8. `move_task` · `stay_from`, "The card id they chose that on, or the d: id of a standing direction that already says where such work runs.": dropped as a repeat of the line-wait wake, which says when to pass a direction's `d:` id and when the card's id.
9. `create_task` · `moment`: kept as "A side_effect task's moment, tag or merge."; "one waiting on any task but a step, an investigation included, names this or waits_for" dropped as a repeat of the outside-actions guide, quoted above.
10. `update_task`, "When the user names a model, pass override_model_id (start_now starts it): it keeps its key and links; never drop it to spawn a replacement.": moved to the task-settings guide, word for word.
11. `update_task`, "When their words keep started work going on another model, named or described (stronger, cheaper, another provider), override_model_id switches it in place, keeping its cards; with none named, pick from models_by_intelligence_bucket.": moved to the task-settings guide, word for word.
12. `update_task` · `crew_speed`, "First mate/Decisions stay Standard.": moved to the task-settings guide, word for word.
13. `update_task` · `crew_speed`, "Unavailable: explained Standard, same model/account.": moved to the task-settings guide, word for word.
14. `update_task` · `crew_speed`, the offers sentence: moved to the task-settings guide, word for word.
15. `update_task` · `decision_cards`: kept as "The captain's Decision cards for this task alone"; what each value does moved to the task-settings guide, word for word.
16. `update_task` · `start_plan`, the first sentence: kept as "files every part and step its card declared"; "with each link, in one write, and answers each key and when it starts; a second call files nothing new" moved to the start-plan guide, word for word.
17. `update_task` · `start_plan`, "changes: your reading of words sent with the approval, shaped as the start-plan guide says.": dropped as a repeat of the start-plan guide, which says "Its changes field is your reading of words sent with the approval, each {…}".
18. `update_task` · `cost_limit`, "Captain's words only.": kept.
19. `update_task` · `cost_limit`, "Number in estimated dollars for task and descendants; none means unlimited; follow inherits nearest answer above, then project, then app.": moved to the task-settings guide, word for word.

Dropped instructions: none. Items 2, 8, 9 and 17 remove only words a guide or wake still serves, or a field the first mate's card cannot use.
