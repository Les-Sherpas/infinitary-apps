# A task's closed card carries its ending's saved fact

A closed card of a task's detail (`inf:tasks:detail`, `taskCardRowSchema`) may carry `endingSaid`, the fact its `ending` was worded from (docs/i18n.md, "Saved facts"), so a window and the phone word how the card ended in their own language, as its past card's line says it.
Its `ending` still holds the English, so a view from before shows that, as it did.
An older home sends no `endingSaid`, and a newer view shows its English `ending`.
