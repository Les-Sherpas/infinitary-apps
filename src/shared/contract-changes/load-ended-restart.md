A run in the `inf:computer:load` answer's `ended` list gains the optional `countedSinceRestart`: true when the app on that computer restarted while the run ran, so its `peakBytes` and `readings` count only the readings taken after the restart.
A home without this change reads past it and keeps the run's peak and readings as before.
A computer without this change sends no `countedSinceRestart`, so its home keeps such a run's readings unmarked, as before.
