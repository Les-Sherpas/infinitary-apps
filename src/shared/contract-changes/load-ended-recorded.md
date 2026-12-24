A run in the `inf:computer:load` answer's `ended` list gains the optional `recordedMs`: how much of its `waitedMs`, from the start, the ended runs of the same wait's earlier stays in line already state, sent when the run took back the place an earlier stay kept.
A home with this change starts that run's record where the last one ended, so the waits it keeps for one place add up to the wait once.
A home without this change reads past it and keeps the whole wait on each record, as before.
A computer without this change sends no `recordedMs`, so its home keeps each record's wait from the first join, as before.
