# I ran it myself on every step that runs a command

A step whose completion was `terminal` offered only Run in Terminal, which shows only in a window in front of a computer the step names, so a captain who ran the command by hand could not finish the step from any window and the work behind it kept waiting.
The captain chose to start the fix: every step with a command now offers I ran it myself in every window and on the phones, and pressing it finishes the step on the captain's word instead of the command's result. Run in Terminal stays as it was.

What the crew and the first mate are now told:

- `emit_card`'s `required_actions` description: the card shows a step's `terminal` command whole with Copy, Run in Terminal and I ran it myself, which completes the step on the captain's word, as exit status 0 also does for completion `terminal`.

The host holds the rest: the button is the step card's one confirmation, `confirm-required-action`, for completion `terminal` and for completion `manual` with a `terminal`; a run still out when it is pressed adds only its line to the thread, never completing the step, offering it again or waking the first mate; and the record reads "Confirmed by you", never "Ran in your terminal".

Home: the `required_actions` description, which already names the step's fields and Run in Terminal.
The words cost about 13 more tokens on the `required_actions` description, which every role's emit_card carries.

Served sentences altered (`node scripts/served-sentences.ts`):

1. tool emit_card · required_actions, in both personas: "… which the card shows whole with Copy and Run in Terminal and which exit status 0 completes for completion terminal, …" now reads "… which the card shows whole with Copy, Run in Terminal and I ran it myself, which completes the step on the captain's word, as exit status 0 also does for completion terminal, …". Mark: kept, one button added.
2. command infinitary-card-axi emit · --required-actions: the same sentence, served from the same description. Mark: kept, as 1.

Added sentences: none.
