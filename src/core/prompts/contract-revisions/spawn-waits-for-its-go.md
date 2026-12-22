# A spawn that leaves merging unset waits for the first mate's go

INF-16583 found why a held batch's repair asked before merging although a standing direction heard from the captain lets such a fix merge on its own: the first mate spawned it without `autonomy_ask` and the direction, so it started at once, and merging from a direction can be set only before a task starts.
A queued task's first start already waits for the first mate's go on the `ready-start` wake, which tells it to apply every standing direction that bears on the task; the captain asked to fix it ("Start the fix now"), and this makes the spawn take that same check.

What the first mate is now served:

- `spawn_crewmate` on a project change with no `autonomy_ask`, while the merge decision use is on and a direction heard from the captain is served to the task's crew, answers "Recorded task <id>, key <key>, titled "<title>"; it shows Starting until you give it the go on the ready-start wake that follows, where you apply the standing directions that bear on it, since its merging can be set from one only before it starts." in place of "it is starting now".
- That task's `ready-start` wake follows, the one a queued task's first start gets, unchanged; its `update_task` direction and `direction_item` are taken, since the task has not started, and its `start_now` starts it. A turn that does neither starts it as it is, as for any queued task.

Every other spawn, and every tool description, the core and every wake's words are unchanged.
Home: `spawn_crewmate`'s answer (`src/core/pi/crewTools.ts`); the hold is `TaskIntake.commission` with `spawnHeldForGo` and `CaptainOverrides.startDirectionServed`.
It is a tool answer, so it costs nothing in the fixed context.
