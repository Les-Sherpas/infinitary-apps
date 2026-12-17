# A Careful builder's crew status says its review is not due while its work still runs

INF-11989, a finding of INF-11983's review of INF-11936: the report sort's row 0e stopped waking the first mate to start a Careful review on a report that names a check-back, or is a turn's closing words while a row 3 witness moves, and the wake another row sends on such a report says to start no review yet. The builder's row in the crew status and the context block still read "waiting for its Careful review: committed at <sha>, no review open and no pass covering it" through that whole check-back, so the first mate read the opposite of its wake in the same turn.

What the first mate is now told (`carefulReviewStatus`, `CrewFacts.reviewState`):

- While the builder's newest report said its work still runs, as row 0e reads it (`TaskRuntime.workRuns`, set when a report call counts and again at the turn's end), the builder's row reads: "not ready for its Careful review yet: committed at <sha>, no review open and no pass covering it, but its newest report named a check-back or closed a turn while its work still ran, so its builder is not done with that version; start no review now: its next report without a check-back wakes you to start it".
- When a review's start was refused, the row names it in place of "no review open" ("no pass covering it, and its review <key> could not start (<reason>)") and ends ", and then start <key>, whose start was refused, rather than filing another review", as the held wake does.
- Unread proof keeps the plain line, as the report wake keeps the plain words: row 0d asks for the review that reads that proof.
- Once a report without a check-back counts, the row reads "waiting for its Careful review: committed at <sha>, ..." as before.

Home: the new line is the crew status's only, beside the plain line it replaces for that state; the report wake's held line (`carefulUnreviewedText`) keeps its own words. The plain line and every other served sentence are unchanged, and the crew status is a read, outside the prompt-budget readings, so `node scripts/served-sentences.ts` lists no sentence removed or altered and the fixed context does not grow.
