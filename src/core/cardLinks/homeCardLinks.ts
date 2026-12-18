import { readFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";
import type { Card } from "@shared/cards";
import type { CoreEventSink } from "../events";
import { cardConsents } from "../orchestrator/automaticChoice";
import { type AppPaths, crewmateCardPicturesDir } from "../paths";
import type { ManagedPolicyOwner } from "../policy/managedPolicy";
import type { AppDatabase } from "../storage/db";
import type { TaskService } from "../tasks/taskService";
import { CardLinkStore } from "./cardLinkStore";
import { CardLinks } from "./cardLinks";
import { SHARE_SERVICE_ADDRESS, ShareServiceClient } from "./shareService";

/** The account name on this computer, which a card's words may hold outside a path; none when the system has none. */
function accountName(): string | undefined {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
}

/** Cards shared as links on the first mate's computer, started once at boot (docs/card-links.md). */
export function startHomeCardLinks(options: {
  db: AppDatabase;
  paths: AppPaths;
  emit: CoreEventSink;
  policy: Pick<ManagedPolicyOwner, "current" | "subscribe">;
  tasks: Pick<TaskService, "get">;
  card: (cardId: string) => Card | undefined;
  answeredWith: (cardId: string) => { said?: string } | undefined;
  homeKey: () => string;
  computerNames: () => string[];
  /** A stand-in share service's address, read only in an unpackaged build (`standIns.ts`). */
  serviceAddress?: string;
}): CardLinks {
  const links = new CardLinks({
    store: new CardLinkStore(options.db),
    client: new ShareServiceClient(options.serviceAddress ?? SHARE_SERVICE_ADDRESS, fetch),
    card: options.card,
    answeredWith: options.answeredWith,
    consentOn: (card) => {
      const record = card.taskId ? options.tasks.get(card.taskId) : undefined;
      const { allowance, validationDecision } = cardConsents(record?.delivery, card.id);
      return allowance || validationDecision;
    },
    disabled: () => options.policy.current().effective.disableCardSharing,
    homeKey: options.homeKey,
    computerNames: () => {
      const account = accountName();
      return [
        ...options.computerNames(),
        hostname().replace(/\.local\.?$/i, ""),
        ...(account ? [account] : []),
      ];
    },
    readFile: (taskId, fileName) => {
      try {
        return readFileSync(join(crewmateCardPicturesDir(options.paths, taskId), fileName));
      } catch {
        return undefined;
      }
    },
    now: Date.now,
    emit: (view) => options.emit("inf:card-links", view),
  });
  options.policy.subscribe(() => options.emit("inf:card-links", links.view()));
  return links;
}
