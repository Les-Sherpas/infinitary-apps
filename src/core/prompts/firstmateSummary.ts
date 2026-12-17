/**
 * What the first mate on Claude keeps when its conversation folds.
 *
 * The Claude client writes each fold's summary itself, with a nine-section
 * prompt built for coding sessions that keeps every request, file and
 * message. The seat hands it these words before each fold
 * (`claudeSummaryInstructions`), and the client adds them at the end of
 * that prompt, where a model folding a long conversation follows them.
 * Crewmates keep the client's default, which suits their coding work; Pi
 * writes its own summary.
 *
 * The words were tuned on the fold summary evaluation
 * (docs/account-evaluation.md, "Fold summary evaluation"). They name no tool,
 * so they read the same whether the first mate is served tools or commands.
 */
// i18n-exempt: served to the first mate's model, never shown
export const FIRSTMATE_SUMMARY_INSTRUCTIONS = `These instructions replace the nine sections above for this conversation. Write the summary with exactly these five headings, in this order, and no others:

1. The captain's live asks
2. Promises
3. Work in flight
4. The captain's rulings
5. Next step

The summary is your only memory of this conversation once it folds: the earlier summary and every message here are gone after it. The host then resends a complete context (crew, tasks, cards, open asks with their first words, directions), you read your open work again, and every task's record stays readable. So the summary keeps what none of those give back: the captain's own words, your promises and what you were in the middle of. Use up to 6,000 tokens (about 20,000 characters), with a brief analysis before it.

1. The captain's live asks: every ask, question or request the captain typed that is not yet answered, delivered or withdrawn, whether made in this conversation or carried in the earlier summary. Give each its own entry: the captain's message quoted whole, exactly as typed, with its day and time, then one line on where it stands (task keys, card id). Copy a carried ask's quote from the earlier summary as it stands. Never point at the earlier summary or name asks only by topic. Keep an ask while its work runs; drop it once it is answered or delivered.
2. Promises: each thing you told the captain or a crewmate you would do, tell, check or show later and have not yet, with the task key and the event or time it waits on.
3. Work in flight: each task, card or check you were driving in your last turns, one entry each with its key or id, what you last did and what it waits on. Begin with what you were reading or doing at the very end, when the fold came.
4. The captain's rulings: choices and preferences the captain stated, in the captain's words, that no standing direction or task holds yet.
5. Next step: the one step you take next.

Never write file contents, code, diffs, paths or a list of tool calls. Never restate task, crew, card, check or quota state the context resends, nor finished work, nor the history of what you did.`;
