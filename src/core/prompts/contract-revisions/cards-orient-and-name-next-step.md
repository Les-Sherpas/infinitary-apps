# Every card orients the captain and ends with what happens next

INF-16227 looked into a crewmate's note that stopped a study at a missed check and left its next step in the report.
The captain could not tell from the card what had happened, what they needed to do or what the crew was doing.
Two served rules caused it: a card had to name the ask it served only on a later turn, and a crewmate was told to put a recommended next move in its report, not on a card.
The captain asked that every card be written as if they had forgotten the task, that no card feel like a dead end, and that existing instructions be reconciled rather than added to; they chose "Approve and build" on the plan.

What the first mate and every crewmate are now told (`CARD_AUTHORING`):

- One rule replaces three sentences (lead with the answer, name the ask on a later turn, decision or note): every card opens by naming the ask it serves, in the captain's terms and with when they made it, or what the crew found, and where that work stands; then it gives its answer; it ends with what happens next, who does it and when.
- Anything waiting on the captain - a choice, a consent, a sign-in, work the crew proposes, or whether work stopped short of their ask goes on - makes the card a decision whose choices each say what follows; any other card is a note naming the crew's next step and its owner.
- What the crew decided or does next is a fact on the card with its owner; the clause sending a recommended next move to the report is gone.
- A card's title and body each stand alone and name the work, never only a PR number or SHA, and a task key comes with its task's title.
- The emit tool's note sentence keeps only that a note is never an unasked FYI; what a note names is the rule above.

What answer tasks and planners are now told:

- The answer brief's card orients the captain before its answer, and an answer that leaves the captain a next step puts it in the card's actions, each choice saying what follows (`intentBrief.ts`).
- A plan's part or step that can stop at a check says in its goal what follows a miss and who decides it (the plans part of `CARD_AUTHORING`, served in `HANDOFF`).

What tool words now say:

- The crewmate's stop says that when the captain ends it, the open card asks them how the work goes on (`crewmateTaskTools.ts`).
- A forge write's reason, an integration call's reason and an ask-ahead's reason are written for a captain who has forgotten the task, naming any choice of theirs the write changes and what follows it (`APPROVAL_REASON_WORDS`, `approvalReason.ts`).

The reader check's readings become clear sentences, oriented and next step (`cardReader.ts`); the replay gate's hand-scored `oriented_share` and `next_step_share` measure the rule on recorded cards (`docs/replay-harness.md`).
No new field, refusal or drawn line reads the words.

Homes: the merged rule, the crew sentence and the title clause in the shared part of `CARD_AUTHORING`; the note sentence in the emit tool's mechanics; the plan step sentence in the plans part.
Token cost: the first mate's fixed context grows by about 34 tokens (characters / 4, the app's own count: +136 characters for the merged rule, +34 for the title clause, -34 for the note sentence). Main already read over its budget before this change, and its trim is separate work.

`FLEET_STARTED_ANSWER_WORDS` (`crewStartedWords.ts`) still sends a fleet-started answer's next move to its report, since that answer goes to the first mate, never the captain (INF-4574).

Served sentences altered (`node scripts/served-sentences.ts`):

For the crewmate and the first mate alike:

1. Before: "A card leads with its answer: one sentence in the open."
   After: "Every card is for a captain who forgot its work: open with the ask it serves, in their terms and when made, or the crew's finding, and where it stands; then answer in a sentence."
   Mark: moved - the answer in a sentence stays, after the opening.
2. Before: "A card that finishes or resumes the captain's ask on a later turn than the one it started in, after a wake, check-back or wait, opens by naming that ask and when they made it."
   After: the same new sentence as 1.
   Mark: moved - naming the ask and when they made it now holds on every card, not only a later turn's.
3. Before: "An answer implying any captain next step, even optional, is a decision; only a pure fact is a note."
   After: "End with what happens next, who acts and when: anything waiting on the captain - a choice, consent, sign-in, work the crew proposes, or whether work stopped short of their ask goes on - makes it a decision whose choices each say what follows; else a note naming the crew's step and owner."
   Mark: moved - any step of the captain's still makes a decision; "even optional" is covered by "a choice" and "work the crew proposes", and a note now names the crew's step instead of being a pure fact.
4. Before: "Card copy is sentence case, factual and free of exclamation points and emoji; title and body each stand alone and name the work plainly, not only a PR number or SHA."
   After: "Card copy is sentence case, factual and free of exclamation points and emoji; title and body each stand alone and name the work plainly, not only a PR number or SHA, a task key always with its title."
   Mark: moved - the body standing alone is now the opening rule in 1; the title still names the work and gains the task key.
5. Before (tool emit_card, and the crewmate's command infinitary-card-axi emit): "A note is one fact the user needs surfaced, never an unasked FYI."
   After: "A note is never an unasked FYI."
   Mark: dropped - "one fact the user needs surfaced", which the merged rule in 3 replaces with a needed fact and the crew's next step.

For the crewmate only:

6. Before: "What the crew decided or already does is a fact with its owner, never a button; a recommended next move on work they did not ask for goes in your report, not on a card."
   After: "What the crew decided or does next is a fact on the card with its owner, never a button."
   Mark: dropped - "a recommended next move on work they did not ask for goes in your report, not on a card", which hid the next step from the card; the rest is kept.
7. Before (tool github_write and the command infinitary-forge-axi write, reason): "Why this write is needed, which the captain reads on the app's approval card."
   After: "What this write does and why, which the captain reads on the app's approval card as your only words there: written for a captain who has forgotten the task, naming any choice of theirs it changes and what follows it."
   Mark: kept - it says all it did, and adds orienting and the captain's choice.

Added for the crewmate only: the stop's "When the captain ends it, your open card asks them how the work goes on.", and the integration call and ask-ahead reasons now carry the same words as 7.
