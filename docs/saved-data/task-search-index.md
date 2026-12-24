# The record's word index

The migration `src/core/storage/migration-steps/task-search-index.ts` adds the tasks tool's word index to the record (`docs/task-record.md`, "Searching the record by its words"): four tables, `task_search_parts`, the FTS5 table `task_search` with its shadow tables, `task_search_queue` and `task_search_fill`, and nineteen triggers on the record's own tables that queue each changed row.
`TaskSearchIndex` is the tables' only writer.
A record with no tasks starts filled; any other fills in steps after the start, and a task not yet filled is found only by its title and goal.
Nothing else in the record changes, so undoing the migration drops the four tables and the triggers, and the next start of a build that has them fills the index again.
An older build refuses the profile, because its migration history names a migration it does not know (`docs/saved-data-compatibility.md`, "Before services start").
The format revision stays at 1.
