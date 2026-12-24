# Short ages

`feedRelativeAge` (`src/shared/relativeAge.ts`) words every short age the desktop's window and its panels draw, `now`, `3m`, `2h`, `1d` in English, from the messages the task record's Activity uses (`recordAgeShortNow` and the three beside it), and `@infinitary/ui` exports it to panels people build.
A reader that puts the age inside a line asks `relativeAge` for its unit, never compares the words: the task record's finished checks (`recordAgeShortAgo`, `recordAgeJustNow`) and the update line's last check (`updateChecked`, `updateCheckedNow`).
A merge card's strip still says its finished checks in English (`checksFinishedAgo`).
The Activity panel's and `FeedLine`'s age column is 32px, as wide as English ever needs, and grows to a longer age, which stays on one line (`tests/browser/activity-ages.test.tsx`).
