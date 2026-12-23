# Any card takes the form the captain asks for

INF-16652's approved plan, part `cards-take-asked-form`, from the captain's words: the first mate's cards "should be able to pretty much do everything the crewmate's cards can do", interactive elements are not only for playable prototypes, and "I can ask for whatever I want, without us resorting to a few prescribed primitives".
The captain answered the plan's optional question `unasked_form` with free-always: unasked motion may start on arrival and loop.
This reverses FI3-796's one pass on a press for every author, and the first mate's static-only line that FI3-872 added.

## What the first mate is now told

The core's sentence "Never author an interactive UI prototype or a multi-option UI exploration with emit_card: an ask for a prototype, a mock-up or a try is a plan with a playable preview, relayed as the plan line says. Your own cards carry static SVG figures, and you draw them." now reads "Your cards carry anything a crewmate's can, scripts, motion, pictures and live reads included. A prototype, mock-up or try of a project's own screens is a plan with a playable preview, relayed as the plan line says."
A project's own screens stay a plan, since the first mate reads no project source.

The GUIDES line names one more guide: "composition - before a card with its own script, style, canvas, picture, demo or live read".
The guide (`FIRSTMATE_COMPOSITION_GUIDE`, the `composition` reader of `CARD_AUTHORING_PARTS`) holds the passages FI3-566 kept out of every first mate request, word for word as a crewmate reads them: the script line, moving figures, demos, pictures, the playable preview and a project's look and fonts.
It adds where a first mate card's files and reads come from: a task's evidence folder the card names, and the reads and sql views `emit_card` declares (part `first-mate-card-reach`).
FI3-566's savings stay: none of those passages reaches the first mate's every-request prompt.

## What every author is now told

- One new sentence beside the runbook override: "The captain's ask for a card's look, layout, motion or interaction overrides core authoring guidance; consent, host effects, footer buttons and frame limits hold."
- The script line reads "Any body may bring its own <style>, classes, <canvas> and an inline <script> (no src), which may add behavior, including inf.action(id, value) for a declared action, and loads nothing.", where it allowed only an inline script.
- The moving-figure passage opens "A figure moves only when motion shows what one still drawing cannot hold", where it said "plays only when a press shows", and "Motion runs on the captain's press or drag, one pass, never on arrival and never in a loop;" now reads "Motion may start on arrival, a press or a drag, and may play once or loop;".
- "Crewmate answers, plans, decisions and notes may include demos." reads "Answers, plans, decisions and notes may include demos.", since the first mate reads it too.
- The project-look passage an answer task reads no longer grants a preview its own `<style>`, which the script line now grants every body: "It may bring its own <style>, classes, CSS lengths and colors, and data-* hooks for its script, and restyles every element it draws." became ", and restyles every element it draws with its own CSS lengths, colors and data-* hooks for its script." `inf.stage` stays the way a decision's settings are kept.

## Homes

- The first mate's cards and a project prototype's route: the core.
- When to read the composition guide: the core's GUIDES line.
- The passages and the first mate's file and read sources: the composition guide.
- The asked-form override, the script line and motion: `CARD_AUTHORING_PARTS`, read by every author.

## Cost

By the app's count (`estimateTokens`, four characters a token), the first mate's fixed context grows by about 75 tokens, and a crewmate's prompt by about 60.
The composition guide is about 800 tokens, read only before such a card.
