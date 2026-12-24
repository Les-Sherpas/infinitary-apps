import { expect, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { cardThread, clickInBody, showCard, shownEntry } from "./stack";

/**
 * Outside request #660: a card opens plain http to a name the captain's
 * Private sites list covers, such as a preview on another of their
 * computers, beside https and loopback; an address written out stays words
 * (docs/card-authoring.md, "Links"). The list lives on the home, so adding
 * or removing a site relinks an open card's body and thread at once, and the
 * main process reads it again before it opens. The system browser is a
 * recorder here.
 */

const TITLE = "The preview is up on your MacBook";
const CARD_ID = "card-private-site-660";
const LISTED = "http://macbook:8300/";
const WRITTEN_OUT = "http://192.168.1.20:8300/";

const recordOpens = (launched: LaunchedApp) =>
  launched.app.evaluate(({ shell }) => {
    const recorded: string[] = [];
    (globalThis as { __fmOpened?: string[] }).__fmOpened = recorded;
    shell.openExternal = async (url: string) => {
      recorded.push(url);
    };
  });

const opened = (launched: LaunchedApp) =>
  launched.app.evaluate(() => (globalThis as { __fmOpened?: string[] }).__fmOpened ?? []);

function seedPreviewCard(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    const task = seedTask(tasks, {
      id: "preview-660",
      title: "Put the preview up",
      status: "queued",
      startPolicy: "on-request",
    });
    const cards = new CardStore(db);
    cards.upsert({
      id: CARD_ID,
      taskId: task.id,
      author: "crewmate",
      meta: "crewmate 1",
      priority: 30,
      title: TITLE,
      body:
        `<p>The preview runs on your MacBook. Open ${LISTED} on any of your devices.</p>` +
        `<p>Its address on your network is ${WRITTEN_OUT}, and the bare name is macbook:8300.</p>`,
      status: "ready",
      createdAt: Date.now(),
      actions: [],
    });
    cards.appendMessage({
      cardId: CARD_ID,
      who: "captain",
      text: "Where can I see it from my phone?",
    });
    cards.appendMessage({
      cardId: CARD_ID,
      who: "crewmate",
      text: `Open ${LISTED} from your phone.`,
    });
  } finally {
    db.close();
  }
}

test("a listed private site's plain http link opens from a card's body and thread, and stops when removed", async () => {
  const userDataDir = scratchDir("infinitary-card-private-sites-");
  seedPreviewCard(userDataDir);
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { app, page } = launched;
    await resizeWindow(app, page, { width: 1640, height: 900 });
    await recordOpens(launched);
    await showCard(page, TITLE);
    const body = cardBody(page, TITLE);
    const cue = shownEntry(page).locator("[data-thread-cue]");
    if ((await cue.count()) > 0) await cue.click();
    const thread = cardThread(page, CARD_ID);
    const bodyLink = body.locator(`a[href="${LISTED}"]`);
    const threadLink = thread.locator(`a[href="${LISTED}"]`);

    await test.step("an unlisted name stays words in the body and the thread", async () => {
      await expect(body.getByText(LISTED)).toBeVisible();
      await expect(thread.getByText(`Open ${LISTED} from your phone.`)).toBeVisible();
      await expect(bodyLink).toHaveCount(0);
      await expect(threadLink).toHaveCount(0);
      await page.evaluate((url) => window.infinitary.app.openExternal(url), LISTED);
      expect(await opened(launched)).toEqual([]);
    });

    await test.step("listing the name links it at once, and a press opens it", async () => {
      await page.evaluate(() => window.infinitary.browser.addPrivateSite("macbook"));
      await expect(bodyLink).toBeVisible();
      await expect(threadLink).toBeVisible();
      await clickInBody(bodyLink);
      await expect.poll(() => opened(launched)).toEqual([LISTED]);
      await threadLink.click();
      await expect.poll(() => opened(launched)).toEqual([LISTED, LISTED]);
    });

    await test.step("an address written out and a bare name:port stay words while the name is listed", async () => {
      await expect(body.locator("a[data-inf-address]")).toHaveCount(1);
      await expect(body.getByText(WRITTEN_OUT, { exact: false })).toBeVisible();
      await page.evaluate((url) => window.infinitary.app.openExternal(url), WRITTEN_OUT);
      expect(await opened(launched)).toEqual([LISTED, LISTED]);
    });

    await test.step("removing the name turns the links back into words, and the main gate refuses it", async () => {
      await page.evaluate(() => window.infinitary.browser.removePrivateSite("macbook"));
      await expect(bodyLink).toHaveCount(0);
      await expect(threadLink).toHaveCount(0);
      await expect(body.getByText(LISTED)).toBeVisible();
      await page.evaluate((url) => window.infinitary.app.openExternal(url), LISTED);
      expect(await opened(launched)).toEqual([LISTED, LISTED]);
    });
  } finally {
    await launched.close();
  }
});
