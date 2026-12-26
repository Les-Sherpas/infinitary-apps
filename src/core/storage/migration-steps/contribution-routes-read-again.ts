import type { Migration } from "../migration";

/**
 * A project an earlier build read with no contribution route, saved as JSON
 * null, is marked JSON false: it still reads as checked, so it publishes as it
 * did, and its next publication reads the host again, so a fork the sign-in
 * can push to records its original project
 * (docs/saved-data/contribution-routes-read-again.md). A saved route is left
 * as it is. `RepoRegistry` alone writes routes and read marks after it.
 */
// i18n-exempt: SQL, never shown
export const migration: Migration = `UPDATE repos SET contribution_json = 'false' WHERE contribution_json = 'null';`;
