# Tasks rows leave the goal and most of the delivery to the record's read

A home with this change sends no `goal` on a Tasks row: the board (`inf:tasks:board`), its pushes (`inf:tasks`, `inf:tasks:delta`), `inf:tasks:search`, `inf:tasks:keys` and a record's `parts` and `partsUnderFinished`.
Such a row's `delivery` keeps only `BOARD_DELIVERY_FIELDS` (`src/shared/tasks.ts`): the mode, the change, its checks and its review.
`inf:tasks:detail` still carries the whole goal and delivery for the task it reads.
`inf:tasks:search` takes an optional second argument, `{ board: true }`, which also lists first the board's rows whose goal holds the text.
A view from before reads a row without `goal` as a task whose goal it has not read, and draws the goal once the record's read answers, as every view's record already does; the fields it draws from a row's delivery are all still there.
A view with this change reads a row from an older home, which still carries both, as before.
