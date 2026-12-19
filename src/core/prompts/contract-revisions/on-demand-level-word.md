# The premium level reads On demand

The level a person asks for by name, saved as `premium`, now reads On demand wherever a person sees it: the Models board, the task record's model menu and Difficulty badge, held tasks, the first mate model's description, and every translation.
The first mate's words have to match the screen, so its served text names the new word.

What the first mate is now told:

- Its models list heads that level `premium (On demand)`, as it heads `high (Hard)` (`levelForFirstmate`), where it used to read `premium` alone.
- spawn_crewmate's `intelligence` rule maps `premium` to On demand where it mapped it to Premium.
- spawn_crewmate's `premium_ask` rule counts an ask for "an on demand (premium) model" in words, and names the hold's action "Try an on demand model".
- The escalation pointer in the core and the escalation guide name that action "Try an on demand model".
- crew_status's hold ways label that action "Try an on demand model".

What a crewmate reads: the programs runbook tells it to say premium as On demand to the captain.

The tools still take the saved values (`premium`, `premium_ask`, `bucket:premium`); only words change.
The fixed context grows by about ten tokens.

Served sentences removed or altered (`node scripts/served-sentences.ts`), each marked kept, since each says all it did with the new word:

1. prompt: "- Escalation is the user's move: read the escalation guide when the user rejects a result in their own words or clicks "Try a premium model" or "Try a stronger model", and before a card on a hold." Kept, naming "Try an on demand model".
2. tool spawn_crewmate · shape: "To the captain a level is its difficulty: high Hard, medium Normal, low Simple, premium Premium." Kept, ending "premium On demand."
3. tool spawn_crewmate · shape: "premium_ask: True only when the user asked for premium or the best model in words, or clicked your "Try a premium model" action." Kept, reading "an on demand (premium) model" and "Try an on demand model".
