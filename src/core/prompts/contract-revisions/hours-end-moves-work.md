# Work already on a computer follows the hours in a direction

INF-14681, piece 3 of INF-14670's plan, on the captain's answer "Move at its turn's end; pause if no computer may take it".
A task Automatic started while a direction's hours allowed its computer kept running there after the hours ended.

The host now asks, once per local quarter hour and computer, whether the standing directions still allow each such task there, and at a safe pause moves it to a computer they allow or pauses it there.
A direction may say such work finishes there, moves or pauses instead; a task whose computer the captain named, or kept, stays.
The host writes the Activity lines itself, quoting the direction.

What the Firstmate is now told:

- The `computer-move-unfinished` wake, for a move the app asked because the directions no longer allow the task's computer, says the app asked it itself, that at the next quarter hour it asks again, moving or pausing the task, and that nothing is owed to the captain unless they ask about it.
  Home: the wake.
- A steer to a task paused this way is held, and the held answer says the task is paused on that computer because the standing directions keep it off that computer now, that the steer is delivered once they let a computer take it, read again each quarter hour, and that moving it with `move_task` on the captain's word also ends the pause.
  Home: the steer tool's held answer.

The prompt and the tools' descriptions and parameters are unchanged, so the fixed context does not grow.
