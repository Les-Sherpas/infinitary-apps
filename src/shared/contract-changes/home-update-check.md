A home answers two new requests about its own update from any paired view: `inf:home-update:check` reads its release source now, and `inf:home-update:channel` sets its update channel (`src/shared/homeUpdate.ts`).
Both answer the home's update status, as `inf:home-update:status` does, and have `reach` `views`.
A view that may only read still asks the check, which passes the read-only gate (`READ_ONLY_ASKS`); the channel request stays refused there, so that view shows the home's channel and changes nothing.
An older app's `inf:devices:app-follow` report passes that gate too, so the home knows across a version split that an app cannot catch up by itself.
The status gains four optional fields: `checkedAt`, when the home's release source last answered; `channelChoice`, whether the channel may be changed from afar; `followers`, each computer that follows the home's version with its version and step, the asking view's own marked `asker`; and `stops.jobsBy`, each task whose background jobs the restart would stop, by its title, with how many.
A home without this change refuses the requests as unknown, and a view shows its update row with no Check for updates and leaves its channel alone.
