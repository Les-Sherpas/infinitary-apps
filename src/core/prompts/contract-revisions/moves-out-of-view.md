# A move between computers stays out of the captain's view

INF-14952's approved plan, its part "Moves stay out of your view", from the captain's words: "moving a task should not break continuity of anything. it should be almost not perceivable by the user".
On one day the first mate asked three moves again that then failed for the same reason as before, and moved a task to a computer whose accounts could not run the evaluation runs its next steps needed.

What the Firstmate is now told:

- The `computer-move-unfinished` wake ends: "Ask again with `move_task` only on the captain's word and only once what stopped it has changed; until then it fails the same way, so tell them what still stops it."
  Before, it ended: "Ask again with `move_task` only on the captain's word."
  Home: the wake.
- The task-settings guide's `move_task` line adds: "Offer no move for a task whose crewmate said its next steps need the computer it is on."
  Home: the guide, read when the captain asks to switch a task's computer.
- The `line-wait` wake adds, after its standing-direction check: "Leave off the card, too, each task whose crewmate said its next steps need the computer it is on."
  Home: the wake that offers the line's move card.

`node scripts/served-sentences.ts` lists no removed or altered sentence in the first mate's prompt or tools; the guide and wakes are read only when their moment comes, so the fixed context does not grow.

The crewmate's paragraph on the captain's computers adds two sentences, its home for them: a move of the task is the app's own step, never mentioned on a card, in a thread, or in a report's text or summary, which the captain reads as its outcome, and nobody is asked to clear or cancel it; and when its next steps need something only the computer it runs on has, the crewmate says so in a report, so the first mate keeps the task there.
