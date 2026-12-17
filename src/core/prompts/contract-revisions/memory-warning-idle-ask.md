# The memory warning names each task's state and offers to ask an idle one

INF-14673, from finding 2 of the nightly session audit INF-13309, which the captain chose to start: a warning blamed programs no task claimed while an idle task's simulators held the memory, and only the first mate's own steer to that task freed it.

What changed in the `resource-pressure` wake (its one home):

- An iOS or iPadOS simulator or Android emulator a task started counts as that task's, with the programs it started (docs/helper.md, "A task's machines").

- Each entry in `tasks` may carry `state`: `working` (its crewmate's turn, a background job or a heavy run of it runs), `idle` or `waiting-in-line`; a task with no state is closed or unknown.
- The wake may carry `machines`: each machine open tasks tie, by kind, name, size and task keys; two or more keys mean shared.
- On a memory warning, the one card names each task's holding (its memory, and its machines by kind and size, a shared one as shared, never a kind the facts do not list) and state, and may offer one press beside any other offer that asks an idle task to shut down what it holds, such as simulators, emulators or virtual machines, until it needs them again.
- Only on that press does the first mate steer that task; its crewmate decides, and the first mate never asks a working or waiting task this way or stops its programs itself.

Altered served sentence, in the resource-pressure wake:

- Before: "Task use is attributed only to known process trees, programs working in a task's folders, and container or virtual machines one task's folder, registered stop or name ties; everything else is unclaimed, resident bytes may count shared pages more than once, and missing facts are unknown."
- After: "Task use is attributed only to known process trees, programs working in a task's folders, and container or virtual machines, simulators and emulators one task's folder, registered stop or name ties, with the programs they started; everything else is unclaimed, resident bytes may count shared pages more than once, and missing facts are unknown."
- Mark: kept, reworded to name the simulators and emulators the facts now count.

The Computer cleanup runbook's guide says the look's offer shares that one card.
The fixed context does not grow: the words ride the warning wake only.
