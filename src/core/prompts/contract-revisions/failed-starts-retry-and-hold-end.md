# A failed start starts again on room, and a hold behind a task ends when it closes

An audit of approved work found tasks that sat still for days: a start that failed for want of a subscription waited until someone asked, its row told the first mate it was waiting for the first mate's go, and a hold the captain chose behind another task stood after that task closed.
The captain asked to build that finding: a failed start says why, starts again by itself once a missing or full subscription has room, and a hold behind another task ends when that task closes, so the first mate hears it.

## What the first mate is now told

- A failed start's wait line names its reason in place of "Waiting for the first mate's go", and says when it starts again by itself.
  Home: the task's wait line, the host's reading in a task's row and record; no served rule changes.
- A new wake, `captain-hold-ended`: a task that waited on the captain's word behind other tasks, whose blockers have all closed.
  It tells the first mate to ask the captain on a card whether to start it now, unless their words already said to start it once that work closed, and to record a keep-waiting answer with update_task captain_stop true.
  Home: the wake.
- create_task's start_policy description says how long a captain_stop's silence lasts on a task with blocked_by: until those all close, when the first mate hears it.
  Home: that tool description.

The spent-allowance wake's words do not change; the app no longer sends it for a task it has already queued to start again.
The fixed context grows by the captain_stop clause, about 20 tokens.

## Marked served sentences

From `node scripts/served-sentences.ts`:

1. tool create_task · start_policy
   - Before: file for later), captain_stop true silences alarms until start.
   - After: file for later), captain_stop true silences alarms until start; on a task with blocked_by, until those all close, when you hear it.
   - Mark: kept (says all it did, and adds how long the silence lasts on a task with blocked_by).
