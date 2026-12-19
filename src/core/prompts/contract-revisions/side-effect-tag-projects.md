# A tag-moment task whose work merged in more than one project

A nightly audit of the first mate's sessions found two tag-moment side-effect tasks that never started and that nobody heard about: their waits merged in two projects, and a tag belongs to one, so the tag watcher never found a tag holding all of their work, while their queue lines kept saying they waited for one.
One sat unstarted for about eight hours until the captain pressed Start; the other waited for weeks until the first mate worked around it by hand.

What the first mate is now told:

- A new wake, `tag-projects`, names the queued side-effect task and each project's share of the merged work it waits on, once for that set of merges, once the first mate has finished a turn on each wait's close, as the `nothing-merged` wake waits.
  It says no tag will ever hold it all, and gives the ways out in its own words, since no tool description says them: read the task's goal and the person's standing directions; remove the waits on the other projects' work with `link_tasks` remove when the goal tells of one project's release, so that project's tag starts it; set `moment` merge with `update_task` when the merges themselves are its moment; otherwise drop it.

What a crewmate reads: nothing new.

The host keeps only typed facts: the project each merged wait merged in (`spansProjects`, `projectShares`), so the ready query and a step's card read one rule. Which way out fits stays the first mate's judgment.
The new words are the wake's alone, served only when such a task exists; the fixed context does not grow.

Served sentences removed or altered (`node scripts/served-sentences.ts`): none; one wake added.
