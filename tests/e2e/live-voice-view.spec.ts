import { expect, type Page, test } from "@playwright/test";
import { VoiceStandIn } from "../../src/core/call/voiceStandIn";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import * as m from "../../src/shared/i18n/messages.generated";
import type { CallLive } from "../../src/shared/liveVoice";
import { seedGrokVoicePicked } from "../helpers/liveVoiceHome";
import { scratchDir } from "../helpers/scratchDirs";
import { voiceSettled } from "./dictation";
import { type LaunchedApp, launchApp } from "./launch";
import { focusOn, pressKey } from "./windowKeys";

/**
 * A call with the first mate from another computer (docs/live-voice.md, "From
 * another computer"), from the approved call plan: the person's other
 * computers "start the same call with the home computer's first mate, using
 * the live voice model picked on the home computer", and "each view sends its
 * own card in front to the same call bridge". Two copies of the app joined
 * over the real paired connection: the voice opens from the first mate's
 * computer alone, hears this window and knows its card, its words reach this
 * window and not the first mate's own, a second call is refused while one is
 * on, and a connection that drops ends the call at both ends with this
 * window's microphone no longer allowed and its line saying "The call
 * dropped" (the captain's pick when a link drops mid-call: end the call and
 * say so).
 *
 * The voice is the stand-in for xAI's realtime address, and the microphone
 * Chromium's fake device, under the app's own permission answer.
 */

const CARDS = { harbour: "Name the harbour", tide: "The evening tide is in" } as const;

function seedHome(dir: string): void {
  const db = openDatabase(dir);
  const cards = new CardStore(db);
  for (const [id, title] of Object.entries(CARDS))
    cards.upsert({
      id,
      title,
      body: "<p>Two choices fit.</p>",
      actions: [{ id: "ok", label: "Use it", default: true }],
      author: "firstmate",
      priority: 50,
      meta: "harbour",
      status: "ready",
      createdAt: Date.now(),
    });
  db.close();
  seedGrokVoicePicked(dir);
}

type Heard = { callHeard?: CallLive[] };

const listen = (page: Page) =>
  page.evaluate(() => {
    const heard: CallLive[] = [];
    (window as unknown as Heard).callHeard = heard;
    window.infinitary.voice.onCall((live) => heard.push(live));
  });
const heard = (page: Page) => page.evaluate(() => (window as unknown as Heard).callHeard ?? []);
const startCall = (page: Page, cardId: string) =>
  page.evaluate((id) => window.infinitary.voice.callStart({ cardId: id }), cardId);
/** Whether the app lets this window open its microphone now. */
const microphoneOpens = (page: Page) =>
  page.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      (stream) => {
        for (const track of stream.getTracks()) track.stop();
        return true;
      },
      () => false,
    ),
  );

test("another computer holds the same call with its own card, and loses it with the connection", async () => {
  test.setTimeout(180_000);
  const voice = new VoiceStandIn();
  const url = await voice.start();
  const proDir = scratchDir("infinitary-call-home-");
  seedHome(proDir);
  const opened: LaunchedApp[] = [];
  try {
    const pro = await launchApp({
      userDataDir: proDir,
      withMockProvider: true,
      env: { INFINITARY_DEVICE_NAME: "MacBook Pro", INFINITARY_LIVE_VOICE_GROK_URL: url },
    });
    opened.push(pro);
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    // No voice address of its own: a call this window opened itself would reach a closed port.
    const air = await launchApp({
      useAppMediaPermissions: true,
      env: { INFINITARY_DEVICE_NAME: "MacBook Air" },
    });
    opened.push(air);
    // Joining starts the window over, so its answer may never return to this page.
    await air.page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    const contact = air.page.locator("[data-remote-control]");
    await expect(contact).toHaveAttribute("data-remote-control", "in-reach");
    await listen(pro.page);
    await listen(air.page);

    const box = air.page.locator("[data-prompt-dock]");
    const row = box.locator("[data-call-row]");
    const callId =
      await test.step("the Call button opens the call from here, on this window's card", async () => {
        await voiceSettled(air.page);
        const call = box.getByRole("button", { name: m.uiCallStart() });
        await focusOn(call);
        await pressKey(call, "Enter");
        await expect(row).toHaveAttribute("data-call-row", "live");
        expect(voice.urls).toHaveLength(1);
        await expect
          .poll(() => Object.values(CARDS).some((title) => voice.instructions()?.includes(title)))
          .toBe(true);
        expect(await microphoneOpens(air.page)).toBe(true);
        const live = (await heard(air.page)).find((one) => one.kind === "state");
        if (!live) throw new Error("No call state reached this window");
        return live.callId;
      });

    await test.step("speech, words and the card in front pass between this window and the voice", async () => {
      await air.page.evaluate(([id, pcm]) => window.infinitary.voice.callAudio(id, pcm), [
        callId,
        btoa("\0".repeat(3200)),
      ] as const);
      await expect
        .poll(() => voice.received.some((sent) => sent.type === "input_audio_buffer.append"))
        .toBe(true);
      voice.say("Two names fit.");
      await expect
        .poll(() => heard(air.page))
        .toContainEqual({ kind: "words", callId, who: "first-mate", text: "Two names fit." });
      await air.page.evaluate((id) => window.infinitary.voice.callCard(id, "tide"), callId);
      await expect.poll(() => voice.instructions()).toContain(CARDS.tide);
      expect(voice.instructions()).not.toContain(CARDS.harbour);
      expect(await heard(pro.page)).toEqual([]);
    });

    await test.step("a second call from the first mate's own window is refused and ends nothing", async () => {
      expect(await startCall(pro.page, "harbour")).toEqual({ started: false, reason: "busy" });
      expect(voice.closes).toBe(0);
    });

    await test.step("a dropped connection ends the call here and at the voice, and shuts the microphone", async () => {
      await pro.close();
      await expect
        .poll(() => heard(air.page))
        .toContainEqual({ kind: "state", callId, state: "ended", ended: "listener-gone" });
      expect(await microphoneOpens(air.page)).toBe(false);
      await expect.poll(() => voice.closes).toBe(1);
      const notice = air.page.locator('[data-call-notice="dropped"]');
      await expect(notice).toContainText(m.shellCallDropped());
      await expect(notice.getByRole("button", { name: m.shellCallAgain() })).toBeVisible();
      await expect(row).toHaveCount(0);
      await air.page.screenshot({ path: test.info().outputPath("call-dropped-joined.png") });
    });
  } finally {
    for (const app of opened.reverse()) await app.close();
    await voice.stop();
  }
});
