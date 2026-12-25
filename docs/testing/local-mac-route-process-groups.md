# The local Mac route's process groups

The load line admits a nested place only from the outer hold's process group (`src/core/placed/loadClaims.ts`).
The local Mac route's rounds and run-alone pass start Playwright through the project's own `node_modules/.bin/playwright`, never `pnpm exec` (`scripts/playwright-command.ts`).
The e2e global setup then asks the line from the hold's process group.
A pnpm that switches to the project's pinned version, as Homebrew's does, starts that version in a process group of its own.
The route's build still starts through pnpm, so on such a pnpm the build runs outside the hold's process group, and the line's memory readings of the hold leave it out.
