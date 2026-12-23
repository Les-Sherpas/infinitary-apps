import type { Migration } from "../migration";
import { addTaskSearchIndex } from "../taskSearchIndex";

/**
 * The record's word index for the tasks search (docs/task-record.md,
 * "Searching the record by its words"). `TaskSearchIndex` is the only writer;
 * no published view reads it. Dropping its four tables and its triggers
 * reverses it.
 */
export const migration: Migration = addTaskSearchIndex;
