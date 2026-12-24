# Trim first mate tool text a guide or a neighbour already says

The first mate core read 556 tokens over its budget (22,376 against 21,820) after the spawn citations (about 180 tokens), the review-window reads (about 60), the card reads, views and files (about 90) and the composition guide with the words around it (about 290) joined it.
This trim takes 722 tokens out, so the core reads 21,654 and keeps 166 tokens of room for the next growth.
The crewmate prompt and both budgets are unchanged.
The words cost the fixed context two entries on the core's GUIDES line and five words in `settle_task`; what moves joins the delivery, required-actions, schedules and directions guides, which are read only when their moment comes.

What leaves the tool text:

- A tool field's pointer to the guide that holds its rules, where the core's GUIDES line already names that field's moment for the same guide: `update_task`'s `crew_speed`, `decision_cards`, `cost_limit`, `runs_on`, `override_model_id`, `repository` and `hold`, `create_task`'s `side_effect` and `moment`, `spawn_crewmate`'s `into` and its shape's `override_model_id` and `review_of`, `move_task`, and the first mate's `emit_card` `required_actions`. `update_task`'s `start_plan` is served bare, as the start-plan guide is read before any start_plan.
- Repeats of a neighbouring text: the shape's `rigor_ask` and `delivery_ask` citation sentence, which `spawn_crewmate`'s `direction` says for all four asks; `start_after`'s "omit the group to start now" and its `after_task`'s likeness to `blocked_by`; `create_task`'s "when-ready can start now; declare blocked_by" and "Basis checked at start", which its `start_policy`, `blocked_by` and the shape's `basis` say; `update_task` `blocked_by`'s "required for when-ready"; `correction_case` `reach`'s list of values, which the flagged correction-review wake names.
- Repeats that a second pass found: `emit_card`'s `settles` (CARD REPLIES says what happens to the choices) and `ask_id` (`spawn_crewmate`'s says it); `update_task`'s `captain_part` (the next-move wake says whose card asks); `correction_case`'s `expectedRevision` and `reply` (the flagged correction-review wake says both); and the fields of `link_tasks`, `steer_crewmate` and `settle_task` whose names or tool descriptions already say what they take.
- TypeBox's `~optional` mark, which three schemas served as a JSON key because a plain object was spread into `Type.Optional` (`create_task`'s `constraints` and `placement_requirements`, `update_task`'s `tags`); the schemas validate as before.

What moves into a guide:

- When a clock is the wrong rule, what hears sooner, what a rule's runs do, and the event screen's and a runbook's rules leave `schedule_prompt` for a new `schedules` guide, read before any `schedule_prompt`. The tool keeps the four kinds, their syntax, "Put all context in prompt." and "Draft if details open."
- What a direction's copies and place ask leaves the core's standing rules for a new `directions` guide, read before `app_change` direction or when one repeats another. The core keeps the Retire/Keep offer and that a direction's trigger or rule starts no work.
- `create_task`'s "When its close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing." joins the delivery guide's hold paragraph, with "a task's close" for "its close".
- `into`'s "it wins over the project's working branch" joins the delivery guide's `into` paragraph.
- The first mate's `required_actions` sentence "Check available access and tools first, and whether the criterion already holds: declare no step already done." opens the required-actions guide; a crewmate's `required_actions` still serves it in place, from the same constant (`STEP_CHECK_FIRST`).

Each rule taken out of a tool text is still said in one home, which `tests/firstmate-fixed-context.test.ts`'s ledger names: the core's GUIDES line, CARD REPLIES, the delivery, required-actions, schedules and directions guides, the flagged correction-review and next-move wakes, `spawn_crewmate`'s `direction`, `start_after`, `blocked_by`, `ask_id` and shape, and `create_task`'s `start_policy` and `blocked_by`.
No rule's home is a refusal, and no protected sentence moves.
It stops at 166 tokens of room rather than the 90% target (19,638 tokens): the captain left how far to trim to the trimmer's judgment, and the remaining text is either a protected sentence, pinned by a test, shared with the crewmate, or a rule a turn needs where it is.

Served sentences removed or altered (`node scripts/served-sentences.ts`): crewmate 0, first mate 55.

1. prompt
   - Before: Same-worded directions kept for several projects: offer once on a card to keep them as one everywhere direction, retiring the copies.
   - Mark: moved, word for word; the directions guide says it, and the GUIDES line says "directions - before app_change direction, or when one repeats another".
2. prompt
   - Before: A crewmate puts project practices in AGENTS.md/CLAUDE.md; fleet rules stay directions.
   - Mark: moved, word for word; the directions guide says it.
3. prompt (the GUIDES line)
   - Mark: kept whole; it gains "schedules - before schedule_prompt; directions - before app_change direction, or when one repeats another;".
4. tool emit_card · required_actions
   - Before: Optional terminal and site fields, a step's wait and its own card: the required-actions guide.
   - Mark: dropped as a repeat; the core's GUIDES line says "required-actions - before declaring a card's required_actions", and the guide opens with what it holds ("A required action also takes optional terminal ...").
5. tool emit_card · required_actions
   - Before: Check available access and tools first, and whether the criterion already holds: declare no step already done.
   - Mark: moved, word for word; the required-actions guide now opens with it.
6. tool emit_card · settles
   - Before: Its choices go, and their message is its answer.
   - Mark: dropped as a repeat; CARD REPLIES in the prompt says "answer naming answers_message with settles: what they decided, in a few words; its choices go and their message is its answer".
7. tool emit_card · ask_id
   - Before: Every open_asks id this card or line answers, such as a question and its correction.
   - After: As spawn_crewmate's ask_id.
   - Mark: dropped as a repeat; `spawn_crewmate`'s `ask_id` says "Every open_asks id this work answers, such as a question and its correction". The command help still answers with the whole sentence.
8. tool spawn_crewmate · shape (rigor_ask and delivery_ask)
   - Before: Or when a standing direction says so, cited in direction.
   - Mark: dropped as a repeat; `spawn_crewmate`'s `direction` still says "The standing direction served to this work that its rigor_ask, delivery_ask, runs_on_ask or autonomy_ask come from instead of the user's words".
9. tool spawn_crewmate · shape (override_model_id)
    - Before: override_model_id: The user-named model, as the task-settings guide says.
    - After: override_model_id: The user-named model.
    - Mark: dropped "as the task-settings guide says"; the GUIDES line says "task-settings - before setting work's model".
10. tool spawn_crewmate · shape (review_of)
    - Before: review_of: Task whose committed work an independent reviewer checks read-only; its fields: the delivery guide.
    - After: review_of: Task whose committed work an independent reviewer checks read-only.
    - Mark: dropped "its fields: the delivery guide"; the GUIDES line says "delivery - a hold, a review".
11. tool spawn_crewmate · into
    - Before: The branch this task starts from and its change goes into, when the captain names a branch for this one piece of work; it wins over the project's working branch.
    - After: The branch this task starts from and its change goes into, when the captain names a branch for this one piece of work.
    - Mark: moved "it wins over the project's working branch"; the delivery guide says "into, when the captain names a branch for one piece of work (spawn_crewmate, create_task or update_task), wins over the project's working branch".
12. tool spawn_crewmate · into
    - Before: Its rules: the delivery guide.
    - Mark: dropped as a repeat; the GUIDES line says "delivery - ... or a branch the captain names for work".
13. tool spawn_crewmate · start_after
    - Before: Queue this work instead of starting it now, until one of these; omit the group to start now.
    - After: Queue this work instead of starting it now, until one of these.
    - Mark: kept; work given no wait to queue on is not queued, which the kept words already say.
14. tool spawn_crewmate · start_after (after_task)
    - Before: after_task: the named task finishes; the same as one blocked_by entry
    - After: after_task: the named task finishes
    - Mark: dropped "the same as one blocked_by entry" as a repeat; `spawn_crewmate`'s `blocked_by` says "Task ids or keys that must close before this work starts; queues it instead of starting now".
15. tool steer_crewmate · task_id
    - Before: Task id or key from context or spawn
    - Mark: dropped; the field's name says it, and the open work in the context block shows both.
16. tool steer_crewmate · message
    - Before: What the crewmate should know or do next
    - Mark: dropped as a repeat; the tool says "Send guidance, feedback or a follow-up to a crewmate's running or idle task."
17. tool settle_task
    - Before: carried_on (carried_by)
    - After: carried_on (carried_by: the task doing its work)
    - Mark: kept, and it gains what `carried_by` names, which that field no longer says (mark 19).
18. tool settle_task · task_id
    - Before: Task id
    - Mark: dropped; the field's name says it.
19. tool settle_task · carried_by
    - Before: For carried_on: task (key or id) carrying its work
    - Mark: moved to the tool's description: "carried_on (carried_by: the task doing its work)".
20. tool settle_task · delivered_in
    - Before: For merged: pull request number or commit id
    - Mark: dropped as a repeat; the tool says "merged (delivered_in: any pull request in its project, or a commit on main)".
21. tool move_task
    - Before: Moves started work to another work computer or this computer at a safe pause; what it waits for and keeps: the task-settings guide.
    - After: Moves started work to another work computer or this computer at a safe pause.
    - Mark: dropped "what it waits for and keeps: the task-settings guide"; the GUIDES line says "task-settings - ... or moving it to another model, computer or repository", and the guide still holds "move_task's safe pause".
22. tool create_task
    - Before: when-ready can start now; declare blocked_by.
    - Mark: dropped as a repeat; `start_policy` says "when-ready starts when blocks/holds clear." and `blocked_by` says "Required for when-ready; [] declares none."
23. tool create_task
    - Before: Basis checked at start.
    - Mark: dropped as a repeat; `basis` reads "As spawn_crewmate's shape.basis.", whose rule says "Name it only when that task carries it; the host ignores an unverified basis."
24. tool create_task
    - Before: When its close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing.
    - Mark: moved; the delivery guide's hold paragraph says "When a task's close ends held work's wait, link_tasks blocks from it to that work this turn and lift the hold that named it; a hold's reason wakes nothing." Its subject is now "a task's close", since it no longer sits on the tool that files the task.
25. tool create_task · side_effect
    - Before: Its waits: the outside-actions guide.
    - Mark: dropped as a repeat; the GUIDES line says "outside-actions - an outside action waiting on work finishing".
26. tool create_task · moment
    - Before: Their rules: the outside-actions guide.
    - Mark: dropped as a repeat; the GUIDES line says "outside-actions - ... a tag wait".
27. tool update_task · captain_part
    - Before: On standing work you were woken about: what only the captain gives, recorded after a decision card naming it in task_id asks them: your own, or its crewmate's you revised or steered.
    - After: On standing work you were woken about: what only the captain gives, recorded once a decision card asks them, as its wake says.
    - Mark: dropped whose card asks and that it names the task; the next-move wake, the only one that asks for this field, says "put that question to them on your own card naming it in task_id, or on its crewmate's card when one about it is up (revise that card with emit_card and its id, or steer the crewmate to ask it there), and record which with update_task captain_part."
28. tool update_task · blocked_by
    - Before: As create_task's blocked_by, required for when-ready.
    - After: As create_task's blocked_by.
    - Mark: dropped "required for when-ready" as a repeat; create_task's `blocked_by`, which this one points to, says "Required for when-ready".
29. tool update_task · repository
    - Before: Alone: same-project move (task-settings guide).
    - After: Alone: same-project move.
    - Mark: dropped "(task-settings guide)"; the GUIDES line says "task-settings - ... or moving it to another model, computer or repository".
30. tool update_task · crew_speed
    - Before: Its rules: the task-settings guide.
    - Mark: dropped as a repeat; the GUIDES line says "task-settings - before setting work's model, crew speed".
31. tool update_task · override_model_id
    - Before: As spawn_crewmate.shape.override_model_id; switching and clearing: task-settings guide.
    - After: As spawn_crewmate.shape.override_model_id.
    - Mark: dropped "switching and clearing: task-settings guide"; the GUIDES line says "task-settings - before setting work's model ... or moving it to another model".
32. tool update_task · decision_cards
    - Before: The captain's Decision cards for this task alone; what each does: the task-settings guide.
    - After: The captain's Decision cards for this task alone.
    - Mark: dropped "what each does: the task-settings guide"; the GUIDES line says "task-settings - before setting work's ... Decision cards".
33. tool update_task · runs_on
    - Before: Automatic's order: task-settings guide.
    - Mark: dropped as a repeat; the GUIDES line says "task-settings - before setting work's ... runs_on".
34. tool update_task · start_plan
    - Before: On an approved plan's key, as the start-plan guide says.
    - Mark: dropped as a repeat; the GUIDES line says "start-plan - before update_task start_plan", and the guide says "update_task start_plan, on an approved plan's key, files every part and step its card declared".
35. tool update_task · cost_limit
    - Before: Captain's words only; its form: the task-settings guide.
    - After: Captain's words only.
    - Mark: dropped "its form: the task-settings guide"; the GUIDES line says "task-settings - before setting work's ... cost limit".
36. tool update_task · hold
    - Before: Fields, wake rules and when a wait is a link instead: the delivery guide.
    - Mark: dropped as a repeat; the GUIDES line says "delivery - a hold".
37. tool link_tasks · from
    - Before: Edge's starting task (id or key)
    - Mark: dropped as a repeat; the tool says "Record a typed edge between tasks (ids or keys)" and what `from` and `to` are for each type.
38. tool link_tasks · to
    - Before: Edge's target task (id or key)
    - Mark: dropped as a repeat, as mark 37.
39. tool schedule_prompt
    - Before: Every clock run is a turn of yours even when nothing changed, so keep clocks for jobs that need judgment each run.
    - Mark: moved, word for word; the schedules guide says it, and the GUIDES line says "schedules - before schedule_prompt".
40. tool schedule_prompt
    - Before: To hear sooner: on_event for an event an integration announces; on_event <integration>/answer_changed to watch a read, which the app makes every minute, waking you only when its answer changes; for what only a program on this computer sees, a crewmate's kept job running infinitary-axi note, heard on inbox/event_arrived.
    - Mark: moved, word for word; the schedules guide says it. The refusal of an interval under 15 minutes still says it too, from the same constant (`SCHEDULE_SOONER`).
41. tool schedule_prompt
    - Before: A started task's wait on a time is update_task hold, not a schedule.
    - Mark: moved, word for word; the schedules guide says it.
42. tool schedule_prompt
    - Before: Runs while the app does; missed runs fold.
    - Mark: moved, word for word; the schedules guide says it.
43. tool schedule_prompt
    - Before: Closing words are its found line.
    - Mark: moved, word for word; the schedules guide says it.
44. tool schedule_prompt · event_waits_for
    - Before: With the event screen on, an event plainly not that skips your turn and is listed in the rule's history.
    - Mark: moved; the schedules guide says "event_waits_for: with the event screen on, an event plainly not that skips your turn and is listed in the rule's history."
45. tool schedule_prompt · event_waits_for
    - Before: Omit to act on all.
    - Mark: moved, word for word; the schedules guide says it, after the event screen's sentence.
46. tool schedule_prompt · runbook
    - Before: Id of the on runbook whose guide asked for this rule; the rule goes when that runbook is turned off.
    - After: Id of the on runbook whose guide asked for this rule.
    - Mark: moved the second half; the schedules guide says "runbook: the rule goes when that runbook is turned off."
47. tool correction_case · reach
    - Before: On offer, where the instruction applies, named on the card's question and its default Keep: a project's id, "everywhere" or "captain" (First mate only).
    - After: On offer, where the instruction applies, named on the card's question and its default Keep.
    - Mark: moved the list of values; the flagged correction-review wake, the only turn that offers one, says "is for that project (inspect's sourceProject); a rule about how any work is done is everywhere; a rule about how you run the work, such as routing, merges and starts, is captain (First mate only)."
48. tool correction_case · expectedRevision
    - Before: On offer, that kept direction's current revision.
    - Mark: dropped as a repeat; the flagged correction-review wake says "offer its whole new wording with that directionId and expectedRevision", and inspect answers each kept direction with its `revision`.
49. tool correction_case · reply
    - Before: On offer, answer a wording reply on the same ordinary card.
    - Mark: dropped as a repeat; the same wake says when the captain replies on the offer card, "offer again with its directionId, expectedRevision, reply and answersMessage".
50. call template steer_crewmate
    - Mark: a placeholder is the field's description, or its name once served bare, so its marks are 15 and 16.
51. call template create_task
    - Mark: the template line serves the tool's description, so its marks are 22, 23 and 24.
52. call template link_tasks
    - Mark: as 50; its marks are 37 and 38.
53. call template move_task
    - Mark: the template line serves the tool's description, so its mark is 21.
54. call template settle_task
    - Mark: as 50, and the line serves the tool's description; its marks are 17 and 18.
55. call template schedule_prompt
    - Mark: the template line serves the tool's description, so its marks are 39 to 43.

The three schemas that served `"~optional": true` list no sentence: the key was never words, and each field stays optional.
