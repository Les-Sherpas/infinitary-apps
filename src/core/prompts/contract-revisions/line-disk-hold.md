# The heavy-run line holds new runs on a disk under 10 GiB

The nightly session audit of Dec 17 found a computer's heavy-run line starting installs, builds and checks while its disk read a few gigabytes free, and the first mate holding runs by hand.
The captain chose to hold new heavy runs only under 10 GiB, the floor the disk pause already uses.

The `disk-filling` wake's first line now says that work starts and places as usual, but a task's new heavy runs wait while the disk holding its work reads under 10 GiB, runs going keep going, and waiting runs start once it reads more.
The `line-wait` wake adds one sentence for a run its disk holds (`diskFreeBytes` on its run): say it waits for disk space, and while Computer cleanup is enabled this wait alone is reason for one card offering the disk look on that computer, unless an offer or look for disk space there is already open.
That wake is this rule's one home; the core and tool descriptions are unchanged, so the fixed context does not grow.

`node scripts/served-sentences.ts` lists no removed or altered served sentence: the altered `disk-filling` sentence is a wake's.
