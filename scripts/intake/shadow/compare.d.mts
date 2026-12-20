export type LocalReply = { number: number; createdAt: string; disposition: string };
export type Comparison = { number: number; outcome: string; shadow: string | null; local: string | null };
// biome-ignore lint/suspicious/noExplicitAny: decisions and usage records are the workflow's own JSON files.
type Json = any;
export function localReplies(comments: Json[], permissions: Record<string, string>, crewmateLine?: string): LocalReply[];
export function compareItem(decision: Json, replies: LocalReply[]): Comparison;
export function usageReport(usages: Json[]): {
  items: number;
  total: Record<string, number>;
  perItem: Record<string, number>;
  limitedAt: string | null;
  ranBeforeLimit: number;
};
export function compareShadow(input: { gates: Json[]; usages: Json[]; replies: LocalReply[] }): {
  rows: Comparison[];
  counts: Record<string, number>;
  agreement: number | null;
  usage: ReturnType<typeof usageReport>;
};
