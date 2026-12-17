# Automatic follows the hours in directions

INF-14670's approved plan, piece 1 (INF-14679): while the computer question is on and its answerer is given the time (`readsHours`), Automatic placement itself reads the standing directions with the local time and whether someone is using each computer, so the first mate no longer pins a task's computer to apply a direction about where or when work runs.
With the question off, or a native decision model answering, nothing but the first mate applies such a direction, and it is told so.

- The update_task `runs_on` parameter now says to name a computer only when the captain names one for this task or crew reports a need, and that a direction about where or when work runs keeps `automatic`, which follows it unless the directions served say it reads no hours now. It replaces "Name a computer only on captain's words or reported crew need." (spawn's `runs_on_ask` says "As update_task's runs_on." and carries it.)
- The context's `directions` end with one line only while a direction stands and Automatic reads no hours: the first mate applies one about where or when work runs itself, with `runs_on` and `start_policy`.
- The `direction` action's line now says what the app itself follows from directions through its decision uses: which computer a task on automatic starts on and when, which model reviews a change, and whether a change merges. When one asks for something neither the app nor the first mate's tools can do, the first mate tells the captain that nothing follows it.
- The captain-start, captain-queue and ready-start wakes add one sentence after applying directions, only while Automatic reads hours: a direction about which computer runs a task, or at which hours, needs no `runs_on` from the first mate while the task is automatic, which follows it. The ready-start wake's hold sentence then opens with "Otherwise". While it reads none, all three keep their earlier words.

The fixed context grows by about 130 tokens; each start wake by about 30 while the sentence is served.
