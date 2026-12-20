# The heavy-run line runs one heavy run at a time on a disk under 10 GiB

The nightly session audit of Dec 17 found a computer's heavy-run line starting installs, builds and checks while its disk read a few gigabytes free, and the first mate holding runs by hand.
The captain chose to hold new heavy runs only under 10 GiB, the floor the disk pause already uses, and for a disk that never reads more chose one heavy run at a time on that disk, never none.

The `disk-filling` wake's first line now says that work starts and places as usual, but while the disk holding a task's work reads under 10 GiB the line starts one heavy run at a time on that disk, runs going keep going, and a waiting run starts once the run going there ends or the disk reads more.
The `line-wait` wake adds one sentence for a run its disk holds (`diskFreeBytes` on its run): say it waits for disk space, and while Computer cleanup is enabled this wait alone is reason for one card offering the disk look on that computer, unless an offer or look for disk space there is already open.
That wake is this rule's one home; the core and tool descriptions are unchanged, so the fixed context does not grow.

`node scripts/served-sentences.ts` lists no removed or altered served sentence: the altered `disk-filling` sentence is a wake's.
