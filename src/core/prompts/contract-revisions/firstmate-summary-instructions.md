# The first mate on Claude folds with its own summary instructions

INF-14720, from INF-14700's fix B: the captain asked for the first mate's own summary instructions, keeping each fold summary near 6,000 tokens, tuned against an evaluation set.
Each fold of the first mate's Claude conversation now ends the client's summary prompt with `FIRSTMATE_SUMMARY_INSTRUCTIONS` (`src/core/prompts/firstmateSummary.ts`), which the seat hands the client through a `PreCompact` hook.
They replace the client's nine coding sections with five: the captain's live asks quoted whole, promises and waiting steps, work in flight, the captain's rulings and the next step, in up to 6,000 tokens, with no file contents, code, paths or task state the context resends.
Their home is the fold's own instructions; the core, the tools and the wakes do not change, so the fixed context does not grow.
Crewmates and the Pi first mate keep their own summary prompts.
