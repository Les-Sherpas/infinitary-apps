# The first mate says its answer on a call before its turn ends

INF-14711 measured a live call where the first mate's spoken reply waited 12.0 s and 11.0 s behind crew work served in the same turn, because a call speaks the reply only once the whole turn ends.
On that answer's card the captain chose "Let the first mate speak mid-turn, told to answer first", and chose against giving spoken words a turn of their own and against folding the conversation ahead of time.

What the first mate is now told:

- A new tool, `say_on_call` (`infinitary-app-axi say-on-call` on commands), takes `words` and says them on the live call now, as the reply to the spoken messages the turn has read, and the turn goes on. The call's reply line at the turn's end is then not spoken again. With no live call waiting on a message the turn read, it says nothing and answers so.
- The spoken-call note under a spoken message gains one sentence: answer the spoken words before any other work in the turn, saying the answer with `say_on_call` once it is known, then doing the rest; without it, only the closing words are spoken, after the whole turn.

Homes: when and how to say it is the tool's description and its `words` parameter; answering first is the spoken-call note (`spokenOnACallNote`, a wake line served only under a spoken message).
The first mate's fixed context grows by about seventy tokens for the tool's name, description and parameter. The note's new sentence costs about forty tokens, served only with a spoken message.

Marked list (`node scripts/served-sentences.ts`): no served sentence is removed or altered. The note's sentences before and after the new one are kept word for word.
