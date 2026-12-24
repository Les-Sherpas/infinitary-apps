import type { GitHubReader } from "./github.mjs";
export type Artifact = {
  id: number;
  created_at: string;
  expired: boolean;
  workflow_run: { id: number } | null;
};
export function isOwnRun(run: {
  path: string;
  head_branch: string;
  repository: { id: number };
  head_repository: { id: number } | null;
}): boolean;
export function newestArtifact(gh: GitHubReader, name: string): Promise<Artifact | null>;
