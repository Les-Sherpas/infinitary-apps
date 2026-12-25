import type { Migration } from "../migration";

/**
 * A project an earlier build read with no contribution route, saved as JSON
 * null, reads as never read, so its next publication reads it again and a
 * fork the sign-in can push to records its original project
 * (docs/saved-data/contribution-routes-read-again.md). A saved route is left
 * as it is. `RepoRegistry` alone writes routes and read marks after it.
 * Nothing restores the marks: the next read saves JSON null again for a
 * project that still has no route.
 */
// i18n-exempt: SQL, never shown
export const migration: Migration = `UPDATE repos SET contribution_json = NULL WHERE contribution_json = 'null';`;
