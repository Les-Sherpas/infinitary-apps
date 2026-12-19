# Where every card is

A view or the command asks the new `inf:cards:places` request for every open card's place, and every ended card's, with the rows an automation card draws, which `inf:cards:list` leaves out.
Each place is one of `on_stack`, `aside`, `waiting` (for a merge, a writer's close-out or its author's answer), `inside` (a row, with the card holding it and that card's place) or `ended`.
An older view never asks it and draws the stack as before; an older home answers it as an unknown request, which the command reports as a failed read.
