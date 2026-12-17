# Protected runs refuse the app's own task commands and name what their copies leave out

Part 1 of INF-7917's plan, which the captain approved with the choice "Allow for this task in place, and native programs where they are".
Outside reports showed protected runs that passed the crew's check and then failed: a load wrapper inside the run, a script that loads files beside it run from its copy, a program started through `env` from a read-only copy, the app's own `git`, and a native program that aborts without the libraries beside it.

What the crew is now told:

- The crewmate's Secrets line at task start (`CREWMATE_SECRETS_LINE` and `CREWMATE_SECRETS_THERE_LINE`) gains one sentence: a protected run starts outside the crewmate's shell, from private copies with only a few variables, so never put `infinitary-load-axi` or another Infinitary command inside it, and run a heavy one without the load wrapper. About 40 tokens, served only to a task granted Secrets.
- The crew's `check` answers the new typed problem `task-command` for a program, interpreter or file argument inside the app's own command folders, with host words saying why; `inject` of such a run stays `unavailable` with no card.
- The checked run names each part that starts from a private copy (`copies`) and whether Allow for this task on its card starts it where it is (`firstInPlace`), with host words for what each copy and the short environment leave out.

Each rule has one home: the start line holds the one sentence; the rest are host answers in `src/core/secrets/commandWords.ts`, read when the crewmate asks. The first mate's own prompt and every tool description are unchanged, so the first mate's fixed context does not grow.
