import { INFINITARY_COMMAND as C } from "../integrations/commandWords";

/** The skill `setup` writes: a pointer at the command, nothing more (the captain's pick). */
export const SKILL_TEXT = `---
name: ${C}
description: Use Infinitary from the terminal as the person - what waits on them, their cards, tasks, crew, allowance, projects, automation and knowledge; their words to their first mate, a card's buttons and a task's own buttons; and notes. Use when asked about Infinitary, its tasks or its cards.
---
Run \`${C}\` first: it shows what waits on the person and the next commands. \`${C} --help\` lists every command, and \`${C} <command> --help\` explains one.
`;
