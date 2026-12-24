# A tasks text search ranks words across the record

INF-8383's approved plan, part 1, from the captain's Approve and build.
The first mate and crewmates looked for earlier decisions with the `tasks` query's `text`, which matched only a task's title and goal, so a decision whose words sat in a card answer, a report or the captain's message was not found.

`text` now finds a typed key first, then every task whose title or goal holds the text in the order it had, then tasks ranked by the words in their reports, cards, card answers, the captain's messages and thread replies.
A text search's list row adds `match`: where it matched (`in`), its `ref` and, outside the title, a snippet of at most 200 characters.
By-key reads, field reads, other filters and the `card` read are unchanged.
The tool surface grows by about 54 tokens (214 characters, counted as the fixed-context tests count) for the first mate and the crewmate alike, and the crewmate's `infinitary-task-axi tasks` help carries the same two sentences.

Each rule this revision adds names its one home:

- What a text search finds, and in what order, is the `text` parameter.
- What a text search's row adds is the `tasks` description.

Removed or altered served sentences (`node scripts/served-sentences.ts`), for the first mate and the crewmate alike unless a line names one:

1. tool tasks, parameter text
   - Before: Substring over title and goal
   - After: Words: a typed key, then title or goal substring matches, then tasks ranked by these words in reports, cards, card answers, the captain's messages and thread replies
   - Mark: altered, on purpose: the substring match stays first, and the words are also ranked across the record.
2. command infinitary-task-axi tasks, flag --text (the crewmate's)
   - Before: Substring over title and goal
   - After: the same words as the tool's `text` above
   - Mark: altered, on purpose, for the same reason.
3. call template, the `tasks` line (the first mate's)
   - Before: the line ends at "card its markup."
   - After: the same line, then "A text search's row adds match: where it matched (in), its ref and a snippet."
   - Mark: kept whole, with the `tasks` description's added sentence after it.

Added sentences, on both surfaces: "A text search's row adds match: where it matched (in), its ref and a snippet." on the `tasks` tool, the first mate's call template and the crewmate's `infinitary-task-axi tasks` help.
