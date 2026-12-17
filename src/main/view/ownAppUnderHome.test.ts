import type { UpdateChecker } from "@core/update/updateChecker";
import type { CoreInvokeChannel } from "@shared/ipc";
import type { UpdateStatus } from "@shared/update";
import { expect, it } from "vitest";
import { answerOwnApp } from "./ownApp";

/**
 * The captain's rule that no computer decides or starts its own update
 * (docs/principles.md, "The home computer updates first") and INF-14651's
 * plan: a copy that controls a first mate's computer which says its version
 * never offers or installs a newer version than that computer runs.
 *
 * A bounded check on the real answers a window's own update gets
 * (`answerOwnApp`): every pair of this copy's version and the first mate's
 * computer's, among the release shapes below, with every version its own
 * release source offers, or none, and whether it says one is available.
 * The versions are typed in release order, so "newer" is read from their
 * place in the list, never from the code under test.
 */
const RELEASES = [
  "0.8.19",
  "0.8.20-alpha.205",
  "0.8.20-alpha.211",
  "0.8.20-alpha.213",
  "0.8.20",
  "0.8.21-alpha.1",
  "0.9.0",
] as const;

/** Every request of this copy's own update that answers with its status, which the window then shows. */
const STATUS_ANSWERS = [
  ["inf:update:status", []],
  ["inf:update:check", []],
  ["inf:update:channel", ["alpha"]],
  ["inf:update:later", []],
  ["inf:update:password-free-off", []],
] as const satisfies readonly (readonly [CoreInvokeChannel, readonly unknown[]])[];

const order = (version: string) => RELEASES.indexOf(version as (typeof RELEASES)[number]);

function statusOf(own: string, latest: string | null, available: boolean): UpdateStatus {
  return {
    currentVersion: own,
    channel: "alpha",
    latestVersion: latest,
    updateAvailable: available,
    releaseUrl: latest ? `https://example.invalid/${latest}` : null,
    upgradeCommand: "",
    install: { asksPassword: false, restarts: true },
    channelChoice: true,
    checkedAt: 1,
    ...(available && latest ? { notice: `Version ${latest} is available.` } : {}),
  };
}

it("never offers or installs a version newer than the first mate's computer runs, in every case up to the bound", async () => {
  let cases = 0;
  for (const own of RELEASES)
    for (const home of [...RELEASES, null])
      for (const latest of [...RELEASES, null])
        for (const available of [true, false]) {
          cases++;
          const status = statusOf(own, latest, available);
          const installs: unknown[] = [];
          let follows = 0;
          const updates = {
            getStatus: async () => status,
            checkNow: async () => status,
            setChannel: async () => status,
            later: async () => status,
            passwordFreeOff: async () => status,
            openReleasePage: async () => {},
            install: async (options?: unknown) => {
              installs.push(options);
              return { ok: true as const };
            },
          } as unknown as UpdateChecker;
          const said = { version: async () => home, follow: () => void follows++ };
          for (const [channel, args] of STATUS_ANSWERS) {
            const shown = (await answerOwnApp(updates, channel, [...args], said)) as UpdateStatus;
            if (home !== null && shown.updateAvailable)
              expect(
                order(shown.latestVersion ?? ""),
                `${channel} own ${own} home ${home} latest ${latest}`,
              ).toBeLessThanOrEqual(order(home));
            // Nothing past that computer is dropped silently: an offer within it stays.
            if (available && latest !== null && (home === null || order(latest) <= order(home)))
              expect(shown.latestVersion).toBe(latest);
          }
          await answerOwnApp(updates, "inf:update:install", [], said);
          // Its own channel's newest installs only while that computer never said its version.
          expect(installs.length, `install own ${own} home ${home}`).toBe(home === null ? 1 : 0);
          // It catches up with that computer's exact version only while it runs an older one.
          expect(follows, `follow own ${own} home ${home}`).toBe(
            home !== null && order(home) > order(own) ? 1 : 0,
          );
        }
  expect(cases).toBe(RELEASES.length * (RELEASES.length + 1) * (RELEASES.length + 1) * 2);
});
