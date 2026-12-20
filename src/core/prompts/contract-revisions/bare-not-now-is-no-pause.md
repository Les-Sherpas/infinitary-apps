# A Not now with no words is no pause

An outside request (#1466, case 1), reproduced by INF-13362 on v0.8.19-alpha.189, v0.8.18 and main: the captain pressed Not now on a first mate card with no words, the first mate took it as the captain asking the work to wait, and on its next-move wake it recorded `update_task` `captain_stop` citing that click.
The host trusts that record, so the begun work got no wake and no card again.
The recorded design reads such an answer as one that changed nothing about the work (`docs/report-sort.md`, "The next-move check"), and nothing the first mate was told said so: every text naming the stop said only "if the captain asked for it to wait".
No host gate is added, since the designed stop is recorded on the first mate's own wake turn, after it reads the history; what counts as the captain's ask stays a judgment in served words.

What the first mate is now told:

- Only the captain's words, or a card choice that says to keep it waiting, ask work to wait: a Not now or other declines choice with no words of theirs is no pause (`CAPTAIN_WAIT_WORDS`, `src/core/prompts/captainWait.ts`).

Homes: the rule's home is `create_task`'s `start_policy`, where when to add `captain_stop` already lives, and `update_task`'s `start_policy` refers to it for a captain-requested pause.
A first mate served commands, as every alpha's is, reads a field's description only through help, and the reported first mate recorded its stop on a wake without one.
So each wake that tells the first mate to record `captain_stop` ends that instruction with the same sentence, one constant: the `next-move` wake for begun work, for a crewmate's filing and for a task its crew stopped, and the `captain-hold-ended` wake.
No served sentence is removed or altered; the sentence is added after each one that names the stop.
The first mate's fixed context grows by that sentence on `start_policy`, about 41 tokens (`tests/firstmate-fixed-context.test.ts`, which also protects it as deciding what reaches the captain); a wake is served only when it comes.
