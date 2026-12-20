# A review sends each auto-fix finding to its builder once per version

Part `c-repeat-finding-asks` of the approved plan for outside issue #2120, which reported unchanged reviews handed back again and again.
At one version - the same commit, evidence revision and validation state - and with no captain answer or reply under the reviewer's own card since (a click on it, or any reply under it, `isCaptainWord`), the host sends each auto-fix finding id to the builder at most once.
A reviewer's typed review that keeps, as auto-fix, a finding id whose fix handoff was already queued at that version records nothing (`repeatedFixes`, checked in `ReportIntake.recordValidationReport`).
The report tool's refusal says what passes: a finding the builder already has from this version stays out of a new record until the builder answers it; once its answer disputes it, says it cannot make it or leaves it unmade, the reviewer records it as ask-user for the captain, or drops it if the answer settles it; findings with new ids still go to the builder as fixes.
One return per findings verdict (INF-9867) stays.

The Firstmate's prompt and tools are unchanged; the fixed context does not grow.

The rule has two served homes, both reviewer wakes outside the prompt-budget readings, and the refusal that answers the call repeats what passes:

- `REVIEW_HANDOFF_NEXT.reread`, for a reviewer reading the builder's answer at the same version: the host refuses a review keeping as auto-fix a finding id it already sent the builder at this version, unless the captain answered or replied under its card since, so it records that finding as ask-user or drops it, while a new id still goes as a fix. About 50 more words.
- `REVIEW_HANDOFF_NEXT.card` (`reviewCardRules`), for a reviewer settling findings in its card turn: a finding the builder already has as a fix from this version stays out of that new record until the builder answers it. About 30 more words.

Served sentences altered:

- `REVIEW_HANDOFF_NEXT.reread`, kept and extended. Before: "A finding you keep that this answer disputes, or says it cannot make, becomes an ask-user finding for the captain, never the same auto-fix again." After: "A finding you keep that this answer disputes, or says it cannot make, becomes an ask-user finding for the captain, never the same auto-fix again: the host refuses a review that keeps as auto-fix a finding id it already sent the builder at this version, unless the captain answered or replied under your card since, so record that finding as ask-user or drop it if the answer settles it; a finding with a new id still goes to the builder as a fix."
- `REVIEW_HANDOFF_NEXT.card`, a sentence added after "Never settle that way a finding the builder's answer at the same version disputes, or says it cannot make: it stays on the card for the captain.": "A finding the builder already has as a fix from this version stays out of that new record until the builder answers it: the host refuses a record that sends it again."
