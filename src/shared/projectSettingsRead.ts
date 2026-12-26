import { routesWork } from "./contributions";
import { type RepoView, reviewGateOn } from "./repos";

export function projectSettingsRead(projects: RepoView[]): Record<string, unknown>[] {
  return projects.map(
    ({
      id,
      name,
      scope,
      path,
      origin,
      host,
      kind,
      delivery,
      autonomy,
      decisionCards,
      rigor,
      costLimit,
      placementRequirements,
      noChecks,
      batchGap,
      contributorDisclosure,
      fileSettings,
      reviewGate,
      workingBranch,
      contribution,
    }) => ({
      id,
      name,
      scope,
      path,
      origin,
      host,
      kind,
      delivery,
      autonomy,
      decisionCards: decisionCards ?? "ask",
      rigor,
      costLimit,
      placementRequirements,
      requireChecks: !noChecks,
      reviewGate: reviewGateOn({ reviewGate }),
      batchGap: batchGap ?? null,
      contributorDisclosure: contributorDisclosure ?? null,
      ...(fileSettings ? { fileSettings } : {}),
      workingBranch: workingBranch ?? null,
      contribution: contribution
        ? {
            upstream: contribution.upstream.fullName,
            fork: contribution.fork?.fullName ?? null,
            destination: contribution.destination,
            chosen:
              contribution.fork !== null &&
              contribution.destination !== null &&
              routesWork(contribution),
          }
        : null,
    }),
  );
}
