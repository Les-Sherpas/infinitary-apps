/**
 * What counts as the captain asking work to wait, served wherever the first
 * mate is told when to record `captain_stop` (#1466): `create_task`'s
 * `start_policy` and each wake that names the stop. A first mate served
 * commands reads a field's description only through help, so the wakes
 * carry the same words. A declines click with no words changes nothing
 * about the work (docs/report-sort.md, "The next-move check"), so a stop
 * recorded on one would silence begun work for good.
 */
// i18n-exempt: served to the first mate's model, never shown to a person
export const CAPTAIN_WAIT_WORDS =
  "Only the captain's words, or a card choice that says to keep it waiting, ask work to wait: a Not now or other declines choice with no words of theirs is no pause.";
