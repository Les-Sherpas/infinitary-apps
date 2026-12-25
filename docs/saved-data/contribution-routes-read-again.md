# Projects read again for a fork's original project

The migration `src/core/storage/migration-steps/contribution-routes-read-again.ts` sets `repos.contribution_json` to JSON false wherever it holds JSON null.
JSON null is the mark an earlier build saved after reading a project with no contribution route (`docs/saved-data-compatibility.md`, "Contribution routes").
That earlier rule recorded a fork only when the signed-in person owned it, so a fork another owner keeps, such as a team's, was marked read with no route.
JSON false reads as checked with no route, as JSON null does, so the project's tasks start and publish as they did.
Its next publication reads the host once more, and `RepoRegistry.readsContributionAgain` is the only reader that tells the two marks apart.
A read that finds such a team's fork saves its route, which shows My fork in Settings and changes nothing about where the project's tasks go until the person picks a target.
A read with any other answer replaces the mark with JSON null, so the project goes on as the earlier build left it,
even when the sign-in can no longer push to it or the project is now the person's own fork.
A read that fails keeps JSON false, so the publication goes on and the next one reads again.
A saved route, with or without a fork, is left as it is.
`RepoRegistry` is the only writer of routes and read marks after the migration.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Removing the migration's history row undoes it: an older build reads JSON false as a read with no route, as it read JSON null.
The format revision therefore stays at 1.
