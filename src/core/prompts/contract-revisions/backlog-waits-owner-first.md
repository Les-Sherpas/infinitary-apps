# The next-move check reads every wait's owner on started work in the backlog

The next-move check read a gate and a blocks link only on open work, so started work in the backlog that waited on other work, a timed hold, a running job or the first mate itself got the `next-move` wake and then the captain's standing-still card.
Two outside reports were this: a card over a task with a recorded wait, and a card whose Start it was refused because the first mate held the task.
INF-15889's approved plan, part backlog-waits, reads each owner the same for open work and started work in the backlog; the captain asked that the first mate resolve such gaps itself rather than let a meaningless decision reach them.

What the first mate is now told:

- The `next-move` wake, and its crew-stop form, on started work in the backlog whose stay began when the last work it waited on closed done, names that work and says to start it with `update_task` start_now and a reason naming that close. The words are the wake's alone, served only in that case. This keeps #357's choice that the first mate starts a stopped task citing a cleared reason; the reason is kept on the task's line.
- The first mate's `update_task` start_now of started work in the backlog with a wait not closed done is refused, naming that work, saying it is told when that work closes and that a start with a reason naming the close then starts it. The words are the refusal's alone; the captain's own Start is not refused.

What a crewmate reads: nothing new.

The host keeps only typed facts: the first mate's assignment, the gate and its kind, the blocks links and their closes, and whether a job runs inside its bound. Whether to start, ask or drop stays the first mate's judgment once the check does raise.
The fixed context does not grow.

Served sentences removed or altered (`node scripts/served-sentences.ts`): none; one sentence added to two wakes and one refusal added.
