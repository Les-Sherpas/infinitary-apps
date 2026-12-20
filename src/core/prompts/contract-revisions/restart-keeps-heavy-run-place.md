# A restart ends a waiting heavy run but keeps its place

Outside request #2120, the approved plan's part "keep its place until its task runs it again": an app restart ends every waiting heavy run's wrapper, and the line now keeps that run's place until its task asks again with the same processors and memory (`docs/heavy-runs.md`, "A whole group's lifetime").

A load-enabled crewmate's `CREWMATE_LOAD_LINE` (`src/core/pi/piResources.ts`), its one served home in the prompt, adds one sentence after the time-limit sentence; the load command's help leaves it out, so the rule is said once: "An app restart ends a waiting run but keeps its place: run the same command with the same processors and memory again, and it rejoins where it was."
This adds about 37 tokens by the app's characters-per-four estimate on a load-enabled crewmate; the first mate's fixed prompt is unchanged.
No served sentence is removed or altered.
