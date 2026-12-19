# Move what only declaring a required action needs to a guide

The first mate's fixed prompt measured 21,848 against a budget of 21,820 on main. Only declaring a required action needs `emit_card`'s `required_actions` words for the `terminal` and `site` fields, a step's wait and what a step's own card carries, and the first mate declares one only on some cards. Those words move word for word into a new first mate guide, `required-actions`, read before declaring a card's required actions; the GUIDES line names it and its moment. The parameter keeps every field name the Claude surface check holds, the merge sentence, the already-done check and the consent and story words. The crewmate's `required_actions` is unchanged, built from the same words (`src/core/prompts/requiredActionWords.ts`). The core now reads 21,599 tokens, 221 under budget. No tool, field or host behavior changes.

## Served sentence marks

`node scripts/served-sentences.ts` against main lists six first mate sentences and no crewmate sentence.

1. **Core, GUIDES line: kept and extended.** Every moment it named stays. It adds "required-actions - before declaring a card's required_actions".
2. **`emit_card.required_actions`, the field list with `terminal` and `site`: kept and moved.** The parameter keeps the list through "completion (manual with label, device-version with deviceId and minVersion, or terminal)" and adds "Optional terminal and site fields, a step's wait and its own card: the required-actions guide." The guide says: "A required action also takes optional terminal {command: the exact text to run, newlines allowed; on: ids of the computers where it may open, this-mac for the first mate's own; folder?: absolute; version?: the full commit the folder must be at}, which the card shows whole with Copy, Run in Terminal and I ran it myself, which completes the step on the captain's word, as exit status 0 also does for completion terminal, and optional site (the host of the website a step is done on, such as example.com, so the captain can hand it to a task's browser)." Its lead-in, "A required action also takes", is the only new wording.
3. **`emit_card.required_actions`, "A step that waits on work … moment_tag?": moved.** The guide says it word for word: "A step that waits on work, its card's merge or a prerequisite that ships, says when it can be done: at_merge true once that work merges; moment tag, with moment_tag? as a part's, once one of the project's tags holds it; or waits_for {integration, event, filter?, why} naming an outside event, such as a deploy run."
4. **`emit_card.required_actions`, "as a part's … deploy run.": moved.** The script splits the same sentence at "moment_tag?"; the guide quotes it whole in mark 3.
5. **`emit_card.required_actions`, "Follow a standing direction that says which, else how the project ships.": moved.** The guide says it word for word after the wait sentence.
6. **`emit_card.required_actions`, "Each step later shows on a card of its own …": moved.** The guide says it word for word: "Each step later shows on a card of its own with only its own fields and the declaring card's files, so its instructions carry every value, command and file name verbatim (a terminal command in terminal) and never point at this or another card."

"Merge never performs them; only the captain can." stays in the parameter word for word; the script does not list it. No instruction is marked dropped.

## Homes

The moved words have one home in the code, `src/core/prompts/requiredActionWords.ts`: the crewmate's `required_actions` serves them, and the first mate's `required-actions` guide (`src/core/prompts/firstmateGuides.ts`) serves them. `tests/firstmate-fixed-context.test.ts` holds each moved rule in the guide and the merge sentence in the parameter.
