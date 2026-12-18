# The tasks query's limit names its cap and default

INF-15111, filed from INF-15099 after INF-14533's reading of a second alpha day of crewmate commands.
Three `infinitary-task-axi tasks` lines that day were refused for `--limit`: Claude sent 200,000 twice and Pi sent 1,200, and a task list takes at most 100 rows.
The template read `[--limit <limit>]`, and the field had no description, so nothing before the refusal named the cap.

## What the first mate and a crewmate now read

- The tasks query's `limit` has a description: "Task-list rows per page: 1 to 100, default 30".
  Its numbers come from the task query's own cap and default (`TASK_QUERY_MAX_LIMIT` and `TASK_QUERY_DEFAULT_LIMIT` in `src/core/tasks/taskQuery.ts`), and the field's maximum reads the same cap.
  Home: the field's description in `TASKS_QUERY_PARAMETERS` (`src/core/pi/taskTools.ts`), which the first mate's tasks tool and a crewmate's share.
- At 45 characters it fits a call template's placeholder (`templatePlaceholder`, at most 64), so the tasks template reads `[--limit <Task-list rows per page: 1 to 100, default 30>]` for a crewmate on commands and on the first mate's tasks line on commands.

Nothing changes in what the tasks query accepts or returns: a list still pages 30 rows unless limit says otherwise, and a limit past 100 is still refused.

## What it costs

On tools, the tasks tool's schema grows by 62 characters, about 16 tokens, for the first mate and for every crewmate reading (`tests/firstmate-fixed-context.test.ts`, `tests/crewmate-fixed-context.test.ts`).
On commands, the tasks template grows by 40 characters, about 10 tokens, and the verb's help row gains the same 45-character description.

## Marked served sentences

From `node scripts/served-sentences.ts`: no served sentence removed or altered.
Added: limit's description on the tasks tool, for both seats, and on `infinitary-task-axi tasks --limit` for a crewmate.
