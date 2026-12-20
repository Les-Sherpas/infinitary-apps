import type { GitHubReader } from "./github.mjs";
import type { Saved } from "../owed-items.mjs";
export const WORKFLOW_FILE: string;
export const BATCHES_PER_RUN: number;
export const BATCHES_PER_DAY: number;
export const DAY_ZONE: string;
export function dayOf(ms: number): string;
export function capBatches(
  batches: number[][],
  options: { ledger: { day: string; batches: number } | null; now: number },
): { start: number[][]; waiting: number; usedToday: number; ledger: { day: string; batches: number } };
export function sinceFrom(previousStart: string | null, now: number): string | null;
export function readListMetadata(gh: GitHubReader, options: { since: string | null; now: number }): Promise<Saved>;
export function previousRunStart(gh: GitHubReader): Promise<string | null>;
export function manualBatches(items: string, batchSize: number): number[][];
