# The window chooses Secrets recovery files for its first mate

A first mate a command started asks the window opened beside it the new `secrets-recovery` kind of `inf:own-window:ask`, with the step `save` or `restore`, since only the window's own program can show a file picker the person sees.
The window answers with the new `secrets-recovery` answer: the archive's and the key's paths its pickers chose, or `cancelled` when the person closed one, or `no-window` when its program has no window open.
Only the paths cross; the first mate writes the new files or reads the chosen ones itself.
A first mate asks only a window that lists this change; a window from before is never asked, and Save encrypted backup and Restore from backup say the window must be opened again.
