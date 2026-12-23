# Trim first mate tool text the GUIDES line or a neighbour already says

The first mate core read 269 tokens over its budget (22,089 against 21,820) after the spawn citations (about 180 tokens), the review-window reads (about 60) and the card reads, views and files (about 90) joined it.
This trim takes 346 tokens out of its tool text, so the core reads 21,743 and keeps 77 tokens of room for the next growth.
The crewmate prompt, both budgets and the core prompt's own words are unchanged.
The words cost nothing: no sentence joins the fixed context, and three sentences join the delivery and required-actions guides, which are read only when their moment comes.

What leaves the tool text:

- A tool field's pointer to the guide that holds its rules, where the core's GUIDES line already names that field's moment for the same guide: `update_task`'s `crew_speed`, `decision_cards`, `cost_limit`, `runs_on`, `override_model_id`, `repository` and `hold`, `create_task`'s `side_effect` and `moment`, `spawn_crewmate`'s `into` and its shape's `override_model_id` and `review_of`, `move_task`, and the first mate's `emit_card` `required_actions`. `update_task`'s `start_plan` is served bare, as the start-plan guide is read before any start_plan.
- Repeats of a neighbouring text: the shape's `rigor_ask` and `delivery_ask` citation sentence, which `spawn_crewmate`'s `direction` says for all four asks; `start_after`'s "omit the group to start now" and its `after_task`'s likeness to `blocked_by`; `create_task`'s "when-ready can start now; declare blocked_by" and "Basis checked at start", which its `start_policy`, `blocked_by` and the shape's `basis` say; `update_task` `blocked_by`'s "required for when-ready"; `correction_case` `reach`'s list of values, which the flagged correction-review wake names.
- TypeBox's `~optional` mark, which three schemas served as a JSON key because a plain object was spread into `Type.Optional` (`create_task`'s `constraints` and `placement_requirements`, `update_task`'s `tags`); the schemas validate as before.

What moves into a guide:

- `create_task`'s "When its close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing." joins the delivery guide's hold paragraph, with "a task's close" for "its close".
- `into`'s "it wins over the project's working branch" joins the delivery guide's `into` paragraph.
- The first mate's `required_actions` sentence "Check available access and tools first, and whether the criterion already holds: declare no step already done." opens the required-actions guide; a crewmate's `required_actions` still serves it in place, from the same constant (`STEP_CHECK_FIRST`).

Each rule taken out of a tool text is still said in one home, which `tests/firstmate-fixed-context.test.ts`'s ledger names: the core's GUIDES line, the delivery and required-actions guides, the flagged correction-review wake, and `spawn_crewmate`'s `direction`, `start_after`, `blocked_by` and shape, and `create_task`'s `start_policy` and `blocked_by`.
No rule's home is a refusal, and no protected sentence moves.
It stops at 77 tokens of room rather than the 90% target (19,638 tokens): the captain left how far to trim to the trimmer's judgment, and the remaining text is either a protected sentence, pinned by a test, shared with the crewmate, or a rule a turn needs where it is.

Served sentences removed or altered (`node scripts/served-sentences.ts`): crewmate 0, first mate 27.

1. tool emit_card · required_actions
   - Before: Optional terminal and site fields, a step's wait and its own card: the required-actions guide.
   - Mark: dropped as a repeat; the core's GUIDES line says "required-actions - before declaring a card's required_actions", and the guide opens with what it holds ("A required action also takes optional terminal ...").
2. tool emit_card · required_actions
   - Before: Check available access and tools first, and whether the criterion already holds: declare no step already done.
   - Mark: moved, word for word; the required-actions guide now opens with it.
3. tool spawn_crewmate · shape (rigor_ask and delivery_ask)
   - Before: Or when a standing direction says so, cited in direction.
   - Mark: dropped as a repeat; `spawn_crewmate`'s `direction` still says "The standing direction served to this work that its rigor_ask, delivery_ask, runs_on_ask or autonomy_ask come from instead of the user's words".
4. tool spawn_crewmate · shape (override_model_id)
   - Before: override_model_id: The user-named model, as the task-settings guide says.
   - After: override_model_id: The user-named model.
   - Mark: dropped "as the task-settings guide says"; the GUIDES line says "task-settings - before setting work's model".
5. tool spawn_crewmate · shape (review_of)
   - Before: review_of: Task whose committed work an independent reviewer checks read-only; its fields: the delivery guide.
   - After: review_of: Task whose committed work an independent reviewer checks read-only.
   - Mark: dropped "its fields: the delivery guide"; the GUIDES line says "delivery - a hold, a review".
6. tool spawn_crewmate · into
   - Before: The branch this task starts from and its change goes into, when the captain names a branch for this one piece of work; it wins over the project's working branch.
   - After: The branch this task starts from and its change goes into, when the captain names a branch for this one piece of work.
   - Mark: moved "it wins over the project's working branch"; the delivery guide says "into, when the captain names a branch for one piece of work (spawn_crewmate, create_task or update_task), wins over the project's working branch".
7. tool spawn_crewmate · into
   - Before: Its rules: the delivery guide.
   - Mark: dropped as a repeat; the GUIDES line says "delivery - ... or a branch the captain names for work".
8. tool spawn_crewmate · start_after
   - Before: Queue this work instead of starting it now, until one of these; omit the group to start now.
   - After: Queue this work instead of starting it now, until one of these.
   - Mark: kept; work given no wait to queue on is not queued, which the kept words already say.
9. tool spawn_crewmate · start_after (after_task)
   - Before: after_task: the named task finishes; the same as one blocked_by entry
   - After: after_task: the named task finishes
   - Mark: dropped "the same as one blocked_by entry" as a repeat; `spawn_crewmate`'s `blocked_by` says "Task ids or keys that must close before this work starts; queues it instead of starting now".
10. tool move_task
    - Before: Moves started work to another work computer or this computer at a safe pause; what it waits for and keeps: the task-settings guide.
    - After: Moves started work to another work computer or this computer at a safe pause.
    - Mark: dropped "what it waits for and keeps: the task-settings guide"; the GUIDES line says "task-settings - ... or moving it to another model, computer or repository", and the guide still holds "move_task's safe pause".
11. tool create_task
    - Before: when-ready can start now; declare blocked_by.
    - Mark: dropped as a repeat; `start_policy` says "when-ready starts when blocks/holds clear." and `blocked_by` says "Required for when-ready; [] declares none."
12. tool create_task
    - Before: Basis checked at start.
    - Mark: dropped as a repeat; `basis` reads "As spawn_crewmate's shape.basis.", whose rule says "Name it only when that task carries it; the host ignores an unverified basis."
13. tool create_task
    - Before: When its close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing.
    - Mark: moved; the delivery guide's hold paragraph says "When a task's close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing." Its subject is now "a task's close", since it no longer sits on the tool that files the task.
14. tool create_task · side_effect
    - Before: Its waits: the outside-actions guide.
    - Mark: dropped as a repeat; the GUIDES line says "outside-actions - an outside action waiting on work finishing".
15. tool create_task · moment
    - Before: Their rules: the outside-actions guide.
    - Mark: dropped as a repeat; the GUIDES line says "outside-actions - ... a tag wait".
16. tool update_task · blocked_by
    - Before: As create_task's blocked_by, required for when-ready.
    - After: As create_task's blocked_by.
    - Mark: dropped "required for when-ready" as a repeat; create_task's `blocked_by`, which this one points to, says "Required for when-ready".
17. tool update_task · repository
    - Before: Alone: same-project move (task-settings guide).
    - After: Alone: same-project move.
    - Mark: dropped "(task-settings guide)"; the GUIDES line says "task-settings - ... or moving it to another model, computer or repository".
18. tool update_task · crew_speed
    - Before: Its rules: the task-settings guide.
    - Mark: dropped as a repeat; the GUIDES line says "task-settings - before setting work's model, crew speed".
19. tool update_task · override_model_id
    - Before: As spawn_crewmate.shape.override_model_id; switching and clearing: task-settings guide.
    - After: As spawn_crewmate.shape.override_model_id.
    - Mark: dropped "switching and clearing: task-settings guide"; the GUIDES line says "task-settings - before setting work's model ... or moving it to another model".
20. tool update_task · decision_cards
    - Before: The captain's Decision cards for this task alone; what each does: the task-settings guide.
    - After: The captain's Decision cards for this task alone.
    - Mark: dropped "what each does: the task-settings guide"; the GUIDES line says "task-settings - before setting work's ... Decision cards".
21. tool update_task · runs_on
    - Before: Automatic's order: task-settings guide.
    - Mark: dropped as a repeat; the GUIDES line says "task-settings - before setting work's ... runs_on".
22. tool update_task · start_plan
    - Before: On an approved plan's key, as the start-plan guide says.
    - Mark: dropped as a repeat; the GUIDES line says "start-plan - before update_task start_plan", and the guide says "update_task start_plan, on an approved plan's key, files every part and step its card declared".
23. tool update_task · cost_limit
    - Before: Captain's words only; its form: the task-settings guide.
    - After: Captain's words only.
    - Mark: dropped "its form: the task-settings guide"; the GUIDES line says "task-settings - before setting work's ... cost limit".
24. tool update_task · hold
    - Before: Fields, wake rules and when a wait is a link instead: the delivery guide.
    - Mark: dropped as a repeat; the GUIDES line says "delivery - a hold".
25. tool correction_case · reach
    - Before: On offer, where the instruction applies, named on the card's question and its default Keep: a project's id, "everywhere" or "captain" (First mate only).
    - After: On offer, where the instruction applies, named on the card's question and its default Keep.
    - Mark: moved the list of values; the flagged correction-review wake, the only turn that offers one, says "is for that project (inspect's sourceProject); a rule about how any work is done is everywhere; a rule about how you run the work, such as routing, merges and starts, is captain (First mate only)."
26. call template create_task
    - Mark: the template line serves the tool's description, so its marks are 11, 12 and 13.
27. call template move_task
    - Mark: the template line serves the tool's description, so its mark is 10.

The three schemas that served `"~optional": true` list no sentence: the key was never words, and each field stays optional.
