# The first mate hears a batch whose checks passed and that has not merged

Outside issue #1941: a batch of approved changes whose checks all passed sat unmerged for hours while GitHub answered each merge with its server error, and nothing said so: no log line, no wake, and the Batches panel read "checking".
The task's brief, from the diagnosis that reproduced it, asked for a wake modelled on `batch-no-checks`, keyed on checks passed and not merged so a pull request the host never reads ready is covered too.

The new first mate `batch-unmerged` wake is this rule's one first mate home.
It goes once for each batch version whose checks passed with nothing holding it half an hour ago or more and that is still open, unless the batch waits on a member's answer to newer words, sits in the host's own merge queue, or has a merge the host took and has not confirmed, which each say so where they show.
It names the batch's pull request and version, its changes' task keys, how long ago its checks passed, and why it is still open: how many merges the host failed with an error the app sends again and the host's words for the last, or that the host has not read it ready to merge, or that it is a draft.
It names three ways out: wait when the host's words name an outage on its side, since the app sends the merge again at each look; stop the batch with `app_change` project-batch-control stop, which also pauses new batches, then start-now; or the captain merges the pull request where the project lives, keeping each commit, and the app's next look records it merged.
It asks the first mate to judge which fits and to tell the captain on one card when the way out needs their choice.
The first mate core and its tool descriptions are unchanged, so its fixed context does not grow.

No served sentence is removed or altered.
