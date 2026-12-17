# The memory warning names each task's state and offers to ask an idle one

INF-14673, from finding 2 of the nightly session audit INF-13309, which the captain chose to start: a warning blamed programs no task claimed while an idle task's simulators held the memory, and only the first mate's own steer to that task freed it.

What changed in the `resource-pressure` wake (its one home):

- Each entry in `tasks` may carry `state`: `working`, `idle` or `waiting-in-line`; a task with no state is closed or unknown.
- On a memory warning, the one card names each task's holding and state, and may offer one press beside any other offer that asks an idle task to shut down what it holds, such as simulators, emulators or virtual machines, until it needs them again.
- Only on that press does the first mate steer that task; its crewmate decides, and the first mate never asks a working or waiting task this way or stops its programs itself.

The Computer cleanup runbook's guide says the look's offer shares that one card.
The fixed context does not grow: the words ride the warning wake only.
