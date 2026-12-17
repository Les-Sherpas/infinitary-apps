# Integration Use on

INF-14501's approved plan, part 4, gives each connected account Use on: All projects, the default, or the projects the captain picks, the way AI accounts have it.
The captain chose "Each account gets Use on: all projects, or ones you pick" and asked that no rule or yes let work outside the list reach a limited account.

What the first mate is told changes only while a connection is limited, so with every connection on All projects its context block and tool answers are as before, apart from one tool line.

- The `integration-settings` action's line (`src/shared/integrationActions.ts`) adds `useOn`, the project ids whose work may reach a connection, null for All projects, and says that work tied to no project, the first mate's own included, reaches only a connection on All projects.
  Its home is that line; the words cost about 45 tokens of fixed context.
- The `integrations` context-block line marks each limited connection "limited by Use on" and ends with one sentence, said once: work in a listed project reaches it, and other work, the first mate's own chat and a rule with no project included, is refused.
  The `integrations` tool's list carries the same sentence as `useOn` on each limited entry, which a crewmate in a listed project reads too.
  Its home is the host's answer (`USE_ON_ROSTER_WORDS`, `src/core/integrations/useOn.ts`).
- A call, show, look or kept ask outside a connection's Use on is refused before any rule or yes, in words naming the setting and Settings → Integrations, and a call naming a shared service lists only the connections the caller may reach.
  Its home is the refusal (`refusalUnderUseOn`, `src/core/integrations/useOn.ts`; `sharedServiceRefusal`, `src/core/integrations/accounts.ts`).
- Saving an Automation rule, a hold's event or a put-off card's event on a limited connection with no project on its list is refused in words naming the setting, and a rule the limit leaves waiting says why in its `stopped`.
  Its home is `Scheduler.checkEvent` and `Scheduler.stopped` (`src/core/orchestrator/scheduler.ts`).

No sentence was removed or altered (`node scripts/served-sentences.ts --base 465aa0967d`).
