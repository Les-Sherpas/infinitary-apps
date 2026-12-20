# An approved validation write waits at the version it starts at

A validation write the captain approved used to need a new request and a new approval after every commit or plan revision, though its request, body and scenario were unchanged: on INF-16040 the captain approved the same two writes four times.
INF-16179 keeps such a write's reviewer clearance and the captain's yes across commits, runs and rewordings of other scenarios, so the write now waits at the newest version for a review of that version instead of being asked again.

What the first mate is now told:

- The `careful-unreviewed` wake names the version the write waits at, not the version it was asked at: "whose effect … waits at <head> for a review at that version to clear it". Its home is that wake.
- The crew status line for the same wait reads "effect … waiting at <head>, which only a review at that version clears". Its home is the crew status the host serves.

What a crewmate now reads:

- The careful-change skill's effect paragraph names the validation write as a second exception beside the prerequisite publication, and says a check's approval covers its one run at the version it started at. Its home is that skill; the refusals of a repeated request and of a start before a review of the current version say the same at the moment of the call.

The host keeps only typed facts: the write's request, its scenario as asked, the newest review's clearance and the version the write started at.
Neither fixed context grows: the wake and status words are served only when their wait exists, and the skill is read when its work comes.

Served sentences removed or altered (`node scripts/served-sentences.ts`), against the base this change builds on: none in the first mate's or a crewmate's fixed instructions.
The wake and status words above are served only when their wait exists, so that listing does not read them; their old and new forms sit in `src/core/orchestrator/carefulReview.test.ts`.
