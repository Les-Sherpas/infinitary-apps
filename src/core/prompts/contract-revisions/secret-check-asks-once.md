# A check with a kept secret asks once, on the Secrets card

Finding 1 of INF-13309's session audit, which the captain chose to build ("Start a task now to build it").
A crewmate testing something with a kept key asked on its own consent card, then Secrets asked again for the same use.
The crew's validation rule (`RIGOR_SAFETY`) now names Secrets' own card beside an integration's: it is the consent for a check that needs a kept secret, so the crewmate raises no card of its own and writes in the request's reason the check, what it may cost and that the check's yes lasts for the rest of the task; when no Secrets card will go up because a saved decision or the task's allowance covers the key, the crewmate asks the check's yes on its own card before the request. The kept entry's words carry its scope, a yes only for the check its reason names, and the Secrets card's own line says the same.
The captain's Allow that starts such a run is kept on the task's Already allowed list, apart from the key's permission, which Secrets alone keeps (`docs/secrets.md`, "One yes for a check and its key").
Its homes: the rule in `RIGOR_SAFETY`; `inject`'s help says what `--reason` carries; the `secrets-use-started` wake and the crewmate's Secrets line say the Allow covers the check the reason named and nothing beyond it.
The first mate's fixed context is unchanged: every line is served to crewmates only.

The altered served sentences, from `node scripts/served-sentences.ts`:

Crewmate, removed or altered sentences: 1.

1. prompt
   - Before: Listing or naming a reference grants no access, and approval to use a secret does not authorize an external action.
   - After: Listing or naming a reference grants no access, and approval to use a secret authorizes no external action; only the captain's Allow on a use's card also covers the check its request's reason named.
   - Mark: kept. It still says approval to use a secret is not consent for an external action, and names the one exception this change adds: the captain's Allow on a use's card.

Crewmate, added sentences: 3 (the altered one above, and two in `RIGOR_SAFETY`).

- A check that needs a kept secret asks once too, on Secrets' own card: its request's reason names the check, what it may cost (a sign-in's allowance, money beyond the key or real data included) and that the check's yes lasts for the rest of this task, and the captain's Allow there is kept on the Already allowed list.
- When Secrets' check answers that no card goes up, because a saved decision or the task's allowance already covers the key, ask the check's yes on your own card before the request.

First mate, removed or altered sentences: 0.
