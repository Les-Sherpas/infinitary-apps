import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WAKE_HUM_GAIN, WAKE_HUM_HZ } from "@shared/liveVoice";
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

  // INF-15549: the call-start trace keeps each piece's score, so a sound that
  // opened a turn can be told from room noise afterwards.
  it("scores each piece with the highest chance of speech it read: high in words, low in the pause", async () => {
    const detector = model.detector();
    const pcm = pcmOf("speech-16k.wav");
    const scores: number[] = [];
    for (let at = 0; at < pcm.length; at += PIECE_BYTES) {
      let score: number | undefined;
      await detector.hears(pcm.subarray(at, at + PIECE_BYTES), (read) => {
        score = read;
      });
      scores.push(score ?? -1);
    }
    // Every full piece is read: 100 ms holds three of the model's 32 ms windows.
    expect(scores.slice(0, -1).every((score) => score >= 0 && score <= 1)).toBe(true);
    // Pieces 10 to 18 lie inside the 0.62-2.04 s pause; pieces 1 to 4 inside the first words.
    expect(Math.max(...scores.slice(10, 19))).toBeLessThan(0.35);
    expect(Math.max(...scores.slice(1, 5))).toBeGreaterThan(0.5);
  });

  it("hears no speech in a noisy room", async () => {
    expect(await heardPieces(model, pcmOf("room-tone-16k.wav"))).toEqual([]);
  });

  // The hum a call plays to keep the sound device awake (INF-15074's steady
  // way) may reach the microphone; it must neither open a quiet call's
  // session nor hide the next word.
  describe("with the call's wake hum at full level in the microphone", () => {
    const withHum = (pcm: Buffer) => {
      const out = Buffer.alloc(pcm.length);
      for (let i = 0; i * 2 + 1 < pcm.length; i++) {
        const hum = WAKE_HUM_GAIN * Math.sin((2 * Math.PI * WAKE_HUM_HZ * i) / 16_000);
        const sample = pcm.readInt16LE(i * 2) + Math.round(hum * 32_767);
        out.writeInt16LE(Math.max(-32_768, Math.min(32_767, sample)), i * 2);
      }
      return out;
    };

    it("hears no speech in the hum alone or over a noisy room", async () => {
      expect(await heardPieces(model, withHum(Buffer.alloc(16_000 * 2 * 5)))).toEqual([]);
      expect(await heardPieces(model, withHum(pcmOf("room-tone-16k.wav")))).toEqual([]);
    });

    it("still marks the word after a pause within 0.1 s, and nothing inside the pause", async () => {
      const heard = await heardPieces(model, withHum(pcmOf("speech-16k.wav")));
      for (let piece = 9; piece <= 19; piece++) expect(heard).not.toContain(piece);
      const first = heard.find((piece) => piece >= 9);
      expect(first).toBeDefined();
      expect((first ?? 99) / 10).toBeLessThanOrEqual(2.14);
    });
  });
});
