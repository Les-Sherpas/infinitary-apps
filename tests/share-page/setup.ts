import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSharePage } from "../../scripts/build-share-page.ts";
import { openModuleRunner, REPO_ROOT } from "../../scripts/moduleRunner.ts";
import {
  SHARE_PORTS_VARIABLE,
  type ShareAddresses,
  shareAddresses,
  startShareServers,
} from "./server";

/** Where the setup leaves the built page and the cards' envelopes for the tests to read. */
export const SHARE_TEST_DIR = join(REPO_ROOT, "out/share-page-test");

export type FixtureCard = {
  file: string;
  title: string;
  author?: string;
  width: "regular" | "wide" | "full";
  buttons: { id: string; label: string }[];
};

/**
 * Starts the servers on ports the system picks, builds the page for their addresses, makes each saved card's envelope
 * as the app makes one when it shares a card (its saved facts worded, its markup and the card stylesheet as the window
 * draws them), and hands the ports to the test processes, which Playwright starts with this process's environment.
 * `SHARE_SERVICE` names the share service itself (a local `wrangler dev`) for the tests to run against instead of the
 * stand-in.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const bundle = join(SHARE_TEST_DIR, "page");
  mkdirSync(SHARE_TEST_DIR, { recursive: true });
  const servers = await startShareServers(bundle, process.env.SHARE_SERVICE);
  try {
    await prepare(bundle, shareAddresses(servers.ports));
  } catch (error) {
    await servers.close();
    throw error;
  }
  process.env[SHARE_PORTS_VARIABLE] = JSON.stringify(servers.ports);
  return () => servers.close();
}

async function prepare(bundle: string, addresses: ShareAddresses): Promise<void> {
  await buildSharePage({
    out: bundle,
    pageOrigin: addresses.page,
    frameOrigin: addresses.frame,
    service: "",
    turnstileScript: addresses.turnstileScript,
    turnstileSite: "stand-in-site",
  });
  const cards = JSON.parse(
    readFileSync(join(import.meta.dirname, "cards/cards.json"), "utf8"),
  ) as FixtureCard[];
  const runner = await openModuleRunner();
  try {
    const { cardBodyMarkup, cardStylesheet } = await runner.import<{
      cardBodyMarkup(body: string): { html: string };
      cardStylesheet(): string;
    }>(join(REPO_ROOT, "src/renderer/src/cards/prototypeSrcdoc.ts"));
    const { wordSaidBody } = await runner.import<{ wordSaidBody(body: string): { body: string } }>(
      join(REPO_ROOT, "src/shared/i18n/said.ts"),
    );
    const envelopes = cards.map((card) => {
      const body = wordSaidBody(
        readFileSync(join(import.meta.dirname, "cards", card.file), "utf8"),
      ).body;
      return {
        format: "infinitary-shared-card",
        version: 1,
        title: card.title,
        ...(card.author ? { author: card.author } : {}),
        language: "en",
        width: card.width,
        html: cardBodyMarkup(body).html,
        style: cardStylesheet(),
        buttons: card.buttons,
      };
    });
    writeFileSync(join(SHARE_TEST_DIR, "envelopes.json"), JSON.stringify(envelopes));
  } finally {
    await runner.close();
  }
}
