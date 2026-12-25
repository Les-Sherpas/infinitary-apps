# Projects read again for a fork's original project

The migration `src/core/storage/migration-steps/contribution-routes-read-again.ts` sets `repos.contribution_json` back to SQL null wherever it holds JSON null.
JSON null is the mark an earlier build saved after reading a project with no contribution route (`docs/saved-data-compatibility.md`, "Contribution routes").
That earlier rule recorded a fork only when the signed-in person owned it, so a fork another owner keeps, such as a team's, was marked read with no route.
A project with SQL null reads as never read, so its next publication reads the host again.
It records a route if the project is a fork the sign-in can push to, and is marked read again otherwise.
A saved route, with or without a fork, is left as it is.
`RepoRegistry` is the only writer of routes and read marks after the migration.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
Removing the migration's history row undoes it; the cleared marks need no restoring, since a read writes them again.
The format revision therefore stays at 1.
