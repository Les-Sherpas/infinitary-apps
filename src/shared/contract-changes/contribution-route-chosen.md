# A contribution route nobody chose yet

Adds an optional `chosen` field, always false when present, to a project's contribution route (`RepoView.contribution`).
It marks a route the home read from the host and nobody picked, such as a team's fork the sign-in can push to: Target project shows My fork, and its tasks keep the project's own addresses and checks.
Picking a target in Settings, Projects saves the route without the field.
A home without the change sends no `chosen` and reads no team fork's original project, so a view shows no Target project for it.
A view without the change ignores `chosen` and shows My fork as the target.
