# One place for every card in every read

For INF-15559 the captain approved part 1 of the plan "one place for every card, read and moved the same everywhere": the first mate had called a card on the captain's stack while it was a row of an automation card the captain had put aside.

Every open card now has one typed place, read once by the card service: `on_stack`, `aside`, `waiting` (for a merge, a writer's close-out or its author's answer), `inside` (a row of an automation card, which takes that card's place) or `ended`.
The words come from one function, each led by the place's name, and replace the host reads of `stackHold` and its words.

What the first mate is now told, all in host reads (a context block section and a tool's answer), never in the fixed context:

- `open_work`'s index and overview carry `place` for a card the stack does not draw, in place of `off_stack`, and say that a card row with no place is on the captain's stack; its card read always carries `place`, and a closed card the stack still shows ended carries `place` ended.
- The context block's `open_cards` rows carry `place` for a card the stack does not draw.
- The crew's card read (`tasks card`) carries `place`, open or ended, in place of `offStack`.

The report wake's card list, the idle ladder's newest note, the steer-not-answer refusal and a thread reply's receipt count a row of an automation card as shown only while that card is on the stack.
Whose turn a card keeps is unchanged, except that a row now takes its automation card's place: a row of a card waiting for its author's answer no longer keeps the captain's turn.
No served sentence of the prompt or a tool description changes (`node scripts/served-sentences.ts`: 0 removed or altered for the first mate and the crewmate).
