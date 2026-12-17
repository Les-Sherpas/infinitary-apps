import type { AccountView } from "@shared/accounts";
import type { QuotaProviderView } from "@shared/quota";
import type { WorkShape } from "@shared/routingPolicy";
import type { ComputerSignIns } from "@shared/signIns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choiceOver } from "../../../tests/helpers/accountSelectors";
import { memoryUsedBytes } from "../placed/memoryUsed";
import type { QuotaService } from "../quota/quotaService";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { computerPool } from "./computerPool";
import { ModelSlots } from "./modelSlots";
import { PlacedWorkScores } from "./placedWork";
import {
  evaluatePlacement,
  type PlacementCandidate,
  resolvePlacementRequirements,
} from "./placementEngine";
import { Router } from "./router";

// Intent, a bug fix: a task named Claude Fable 5.2 read "Automatic chose MacBook Pro: it can run
// this project and had room to start" and failed within two seconds on Claude's weekly limit,
// while another computer served Fable with room; the app had read the MacBook's Claude allowance
// as used up half an hour before. A named model takes the turn before the ladder, so the ladder's
// spent check never saw it. Kept as they were: a named model is never swapped for another, an
// account that keeps going on credits still has room, and an unread allowance is not spent.

const NOW = Date.parse("2026-12-16T17:33:27Z");
const WEEKLY_RESET = Date.parse("2026-12-18T09:00:00Z");
const FABLE = { provider: "anthropic-claude", id: "claude-fable-5-2" };
const SOL = { provider: "openai-codex", id: "gpt-6.2-sol" };
const KIB = 1024;

function account(id: string, providerId: string): AccountView {
  return {
    id,
    providerId,
    kind: "subscription_oauth",
    label: id,
    enabled: true,
    connected: true,
    pinned: false,
    createdAt: 1,
  };
}

/** Claude's weekly window as a computer reads it: `left` percent, or no reading at all. */
type Claude = "room" | "spent" | "spent-on-credits" | "unread";

function claudeReading(state: Claude): QuotaProviderView[] {
  if (state === "unread") return [];
  return [
    {
      provider: "claude",
      label: "Claude",
      accountId: "acct-claude",
      accountLabel: "acct-claude",
      status: "ok",
      stale: false,
      windows: [
        {
          id: "seven_day",
          label: "weekly",
          percentRemaining: state === "room" ? 64 : 0,
          resetsAtMs: WEEKLY_RESET,
        },
      ],
      ...(state === "spent-on-credits"
        ? { keepGoingOnCredits: true, credits: { state: "available" as const } }
        : {}),
    },
  ];
}

/** What a computer that runs work says: Claude (Fable) and Codex (GPT-6.2 Sol) signed in. */
function said(claude: Claude): ComputerSignIns {
  return {
    providers: [],
    accounts: [account("acct-claude", FABLE.provider), account("acct-codex", SOL.provider)],
    quota: {
      generatedAt: new Date(NOW).toISOString(),
      fetchedAt: NOW,
      providers: [
        ...claudeReading(claude),
        {
          provider: "codex",
          label: "Codex",
          accountId: "acct-codex",
          accountLabel: "acct-codex",
          status: "ok",
          stale: false,
          windows: [
            { id: "weekly", label: "weekly", percentRemaining: 80, resetsAtMs: WEEKLY_RESET },
          ],
        },
      ],
    },
    served: [
      { accountId: "acct-claude", models: [FABLE] },
      { accountId: "acct-codex", models: [SOL] },
    ],
  };
}

function router(): Router {
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const slots = new ModelSlots({
    settings,
    accounts: () => [
      { accountId: "a", accountLabel: "a", providerId: FABLE.provider, models: [FABLE] },
      { accountId: "b", accountLabel: "b", providerId: SOL.provider, models: [SOL] },
    ],
    quotaModels: () => undefined,
  });
  slots.reconcile();
  for (const slot of ["premium", "high", "medium", "low"] as const) {
    slots.setSlotMembership(`${FABLE.provider}/${FABLE.id}`, slot, slot === "premium");
    slots.setSlotMembership(`${SOL.provider}/${SOL.id}`, slot, slot === "high");
  }
  return new Router({
    decisions: new DecisionStore(db),
    settings,
    quota: { latest: () => null, latestModels: () => null } as unknown as QuotaService,
    availableModels: () => [],
    slots,
    placedWork: new PlacedWorkScores(db, settings),
  });
}

/**
 * A computer's resource reading in the shape a 24 GiB Mac reported, with `idle` of its ten cores
 * free, so room alone picks the computer with the larger `idle`.
 */
function resources(idle: number): PlacementCandidate["resources"] {
  const memory = {
    totalBytes: 25_165_824 * KIB,
    freeBytes: 356_672 * KIB,
    purgeableBytes: 335_184 * KIB,
    fileBackedBytes: 6_852_624 * KIB,
  };
  return {
    status: "fresh",
    ageMs: 50,
    memoryUsedBytes: memoryUsedBytes(memory) ?? 0,
    observation: {
      epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
      sequence: 1,
      status: "sampled",
      sampleMs: 250,
      cpu: { logicalCpus: 10, idleFraction: idle },
      memory,
    },
  };
}

const named: WorkShape = { kind: "fix", override_model_id: FABLE.id };
const requirements = resolvePlacementRequirements({
  home: { system: "macos", chip: "arm64" },
  workingCopy: true,
});

/** Each computer's own preview of the named task, then Automatic's comparison of them. */
function place(computers: { id: string; name: string; claude: Claude; idle: number }[]) {
  const routing = router();
  const candidates = computers.map((computer, index): PlacementCandidate => {
    const signIns = said(computer.claude);
    const pool = {
      ...computerPool(
        computer.name,
        signIns,
        [
          { ...FABLE, name: "Claude Fable 5.2" },
          { ...SOL, name: "GPT-6.2 Sol" },
        ],
        NOW,
        choiceOver(computer.id, signIns, () => NOW),
      ),
      deviceId: computer.id,
      place: computer.name,
    };
    return {
      computerId: computer.id,
      inReach: true,
      workEnabled: true,
      system: "macos",
      chip: "arm64",
      tools: { git: "available" },
      projectAccess: "available",
      physicalComputerId: String(index + 1).repeat(64),
      resources: resources(computer.idle),
      model: routing.preview("fix the sync engine", named, {
        pool,
        placed: { work: [], samples: [], charges: {} },
      }),
    };
  });
  return evaluatePlacement({ requirements, candidates, reservations: [] });
}

const STATES: readonly Claude[] = ["room", "spent", "spent-on-credits", "unread"];
const ROOMY = 0.77;
const BUSY = 0.1;

describe("Automatic places a task with a named model only where that model's allowance has room", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  // Bounded check: every pair of Fable allowance states on two computers, with either one roomier.
  const cases = STATES.flatMap((macBook) =>
    STATES.flatMap((macMini) =>
      (["macbook-pro", "mac-mini"] as const).map((roomier) => ({ macBook, macMini, roomier })),
    ),
  );
  it.each(cases)(
    "MacBook Pro's Fable $macBook, Mac mini's Fable $macMini, $roomier roomier",
    ({ macBook, macMini, roomier }) => {
      const computers = [
        { id: "macbook-pro", name: "MacBook Pro", claude: macBook },
        { id: "mac-mini", name: "Mac mini", claude: macMini },
      ].map((computer) => ({ ...computer, idle: computer.id === roomier ? ROOMY : BUSY }));
      const decision = place(computers);

      const serves = computers.filter((computer) => computer.claude !== "spent");
      const expected = serves.find((computer) => computer.id === roomier) ?? serves[0];
      expect(decision.chosen?.computerId).toBe(expected?.id);
      if (decision.chosen) expect(decision.chosen.model?.result.choice).toEqual(FABLE);
      for (const computer of computers) {
        if (computer.claude !== "spent") continue;
        const row = decision.candidates.find((candidate) => candidate.computerId === computer.id);
        expect(row?.rejections).toContain("model-unavailable");
        expect(row?.model?.result.choice).toBeUndefined();
      }
    },
  );
});
