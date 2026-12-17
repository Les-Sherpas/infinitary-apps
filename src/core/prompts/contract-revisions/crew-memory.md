# The system holding or stopping a crewmate's program wakes its crewmate

INF-11789's plan for outside request #480, part 2, the captain's "Hold them at a ceiling; stop one only if holding fails".
On a Linux computer one task's programs used up memory and swap until the system stopped the app; programs now run in groups under one memory ceiling, and nothing told a crewmate when the system held or stopped its programs there.

What a crewmate is now told:

- A new crewmate wake, `crew-memory`: when the system slows the task's programs at the memory ceiling every task's programs share on that computer, or stops one of them when memory runs out, the crewmate hears once per event which computer, which program, how much memory it or its task's programs used and the ceiling, with the words that the app stopped nothing.

Home: the wake's words, `JOB_WORDS` in `src/core/orchestrator/jobWakes.ts`.
The first mate's prompt, tools and wakes are unchanged, so its fixed context does not grow.
The host reads only typed facts: the counters the kernel keeps in each task's group (`memory.events`, `memory.pressure`, `memory.current`) and whether the task is open.
