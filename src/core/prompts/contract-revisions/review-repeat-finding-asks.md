# A review sends each auto-fix finding to its builder once per version

Part `c-repeat-finding-asks` of the approved plan for outside issue #2120, which reported unchanged reviews handed back again and again.
At one version - the same commit, evidence revision and validation state - and with no captain answer on the reviewer's own card since, the host sends each auto-fix finding id to the builder at most once.
A reviewer's typed review that keeps, as auto-fix, a finding id whose fix handoff already went at that version records nothing; the report tool's refusal says what passes: record it as ask-user for the captain, or drop it if the builder's answer settles it (`repeatedFixes`, checked in `ReportIntake.recordValidationReport`).
A finding with a new id still goes to the builder as a fix, and one return per findings verdict (INF-9867) stays.

The Firstmate's prompt and tools are unchanged; the fixed context does not grow.

A reviewer hears in `REVIEW_HANDOFF_NEXT.reread`, its one home (a wake, outside the prompt-budget readings), that the host refuses a review keeping as auto-fix a finding id it already sent the builder at this version unless the captain answered its card since, so it records that finding as ask-user or drops it, while a new id still goes as a fix. The refusal that answers the call repeats what passes. About 50 more words in that handoff.

Served sentences altered (`REVIEW_HANDOFF_NEXT.reread`, a wake, outside the prompt-budget readings):

- Before: "A finding you keep that this answer disputes, or says it cannot make, becomes an ask-user finding for the captain, never the same auto-fix again."
- After: "A finding you keep that this answer disputes, or says it cannot make, becomes an ask-user finding for the captain, never the same auto-fix again: the host refuses a review that keeps as auto-fix a finding id it already sent the builder at this version, unless the captain answered your card since, so record that finding as ask-user or drop it if the answer settles it; a finding with a new id still goes to the builder as a fix." (kept, extended)
