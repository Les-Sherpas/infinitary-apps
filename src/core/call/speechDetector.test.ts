import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadSpeechModel, type SpeechModel, speechModelPath } from "./speechDetector";

/**
 * The detector a quiet call reopens on (docs/live-voice.md, "A quiet call";
 * the captain's ask to stop paying for a call's silence). Fixtures are real
 * recordings at 16 kHz mono, as the window sends them: a public-domain
 * LibriVox reading (tests/fixtures/sound/README.md) with a pause ffmpeg's
 * silencedetect placed at 0.62-2.04 s, and a noisy room tone.
 */

const ROOT = join(__dirname, "..", "..", "..");
const PIECE_BYTES = 3_200; // 100 ms, as the window's capture sends

function pcmOf(name: string): Buffer {
  const wav = readFileSync(join(ROOT, "tests", "fixtures", "sound", name));
  const data = wav.indexOf("data", 12, "latin1");
  return wav.subarray(data + 8, data + 8 + wav.readUInt32LE(data + 4));
}

async function heardPieces(model: SpeechModel, pcm: Buffer): Promise<number[]> {
  const detector = model.detector();
  const heard: number[] = [];
  for (let at = 0, piece = 0; at < pcm.length; at += PIECE_BYTES, piece++)
    if (await detector.hears(pcm.subarray(at, at + PIECE_BYTES))) heard.push(piece);
  return heard;
}

describe("speech detector", () => {
  let model: SpeechModel;
  beforeAll(async () => {
    const loaded = await loadSpeechModel(
      speechModelPath({ packaged: false, resourcesDir: "", appDir: ROOT }),
    );
    if (!loaded) throw new Error("the shipped speech model did not load");
    model = loaded;
  });

  it("marks speech within 0.1 s of a word after a pause, and nothing inside the pause", async () => {
    const heard = await heardPieces(model, pcmOf("speech-16k.wav"));
    // The pause from 0.62 s to 2.04 s: pieces 9 to 19 lie wholly inside it, after speech has ended.
    for (let piece = 9; piece <= 19; piece++) expect(heard).not.toContain(piece);
    const first = heard.find((piece) => piece >= 9);
    // The word at 2.04 s is marked in a piece starting no later than 2.14 s.
    expect(first).toBeDefined();
    expect((first ?? 99) / 10).toBeLessThanOrEqual(2.14);
  });

  it("hears no speech in a noisy room", async () => {
    expect(await heardPieces(model, pcmOf("room-tone-16k.wav"))).toEqual([]);
  });
});
