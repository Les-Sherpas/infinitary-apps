# Work may name a card choice the context told of as its origin

INF-14715's card read "You asked" with the message that started its group, INF-11011, though the captain's choice on INF-10103's crewmate card ("Not yet: fix relaunch, typing lag and memory, then sit again privately") started it.
That choice went to INF-10103's crewmate, so the first mate's turn, woken by an unrelated notice, read it only as a `captain_resolutions` line in the context steered in after a fold.
Its `create_task` and `spawn_crewmate` named the card with `origin`; the host refused both, since the turn had read no wake for that card, and the retries without `origin` saved none.
The crewmate's report relaying the choice waited unread and was dropped when INF-10103 settled.
The captain asked whether the line was wrong, and this fix came from that question.

What changed for the first mate:

- `create_task`'s `origin` description, which every other tool's points at, now says a card choice `captain_resolutions` lists counts too, when the work answers it.
  Naming one saves that card's choice as the work's origin, so its line reads "You chose on" that card.
- Such a choice is never a source the turn read: it is not the origin of a filing that names none, it is not counted beside an automation's run, and it gives the action none of the captain's authority, since its line says it is no request.
- A turn can name only a choice its own context listed; the next turn, whose context no longer lists it, cannot.
- The refusal of an `origin` the turn cannot name now lists the told choices' card ids beside the sources it read.

Homes: the `origin` parameter's description, and `unknownOriginRefusal` in `withAskAttribution`, which is the one home of the refusal's words.
The description grows by about 17 tokens of fixed context (characters / 4).

No served sentence is removed or altered: the description keeps its sentence and adds one.
