// Written by `node scripts/migration-order.ts --write` from src/core/storage/migration-steps/. Never edit it by hand.
import type { Migration } from "./migration";
import { migration as cardRowEndingsStep } from "./migration-steps/card-row-endings";
import { migration as taskSearchIndexStep } from "./migration-steps/task-search-index";

export const MIGRATION_STEPS: readonly Migration[] = [
  cardRowEndingsStep,
  taskSearchIndexStep,
];
