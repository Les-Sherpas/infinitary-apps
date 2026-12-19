import { existsSync } from "node:fs";
import { join } from "node:path";
import { VOICE_INPUT_RATE } from "./voiceSession";

/**
 * Whether the person is speaking, on the first mate's computer
 * (docs/live-voice.md, "A quiet call"): Silero's speech detector on the ONNX
 * Runtime the app already ships for dictation, read piece by piece from what
 * the window sends. A quiet call's session closes and reopens on what it says,
 * whatever voice the call uses. Audio stays in memory (D-13).
 */

/** Silero reads 512 samples at a time at 16 kHz, with the 64 before them as context. */
const WINDOW = 512;
const CONTEXT = 64;

/** A window this likely to be speech starts speech, when the next one is too. */
const START = 0.5;
/**
 * Speech goes on while windows stay this likely; Silero's own pipeline ends it
 * 0.15 under the start.
 */
const GO_ON = 0.35;
/**
 * Windows in a row over `START` before speech starts: a detector fresh on
 * room noise reads its very first window as speech, and two in a row are
 * still within 0.07 s of the first word.
 */
const IN_A_ROW = 2;

/** Where the shipped model is: the app's resources once packaged, the checkout otherwise. */
export function speechModelPath(app: { packaged: boolean; resourcesDir: string; appDir: string }) {
  return app.packaged
    ? join(app.resourcesDir, "silero-vad", "silero_vad.onnx")
    : join(app.appDir, "resources", "silero-vad", "silero_vad.onnx");
}

type Tensor = { data: unknown };
type Session = { run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>> };
type Runtime = {
  InferenceSession: { create(path: string): Promise<Session> };
  Tensor: new (type: string, data: unknown, dims: readonly number[]) => unknown;
};

/** One call's detector: it keeps the model's state between the pieces it reads, in order. */
export type SpeechDetector = {
  /**
   * Whether the person speaks anywhere in this piece of 16 kHz 16-bit mono;
   * `scored` gets the highest chance of speech the model read in it.
   */
  hears(pcm: Buffer, scored?: (score: number) => void): Promise<boolean>;
};

/** The loaded model, which gives each call a detector of its own. */
export type SpeechModel = { detector(): SpeechDetector };

/**
 * Loads the model once; undefined when the runtime or the file is not there,
 * and a call then keeps its session open as before.
 */
export async function loadSpeechModel(path: string): Promise<SpeechModel | undefined> {
  if (!existsSync(path)) return undefined;
  try {
    const runtime = (await import("onnxruntime-node")) as unknown as Runtime;
    const session = await runtime.InferenceSession.create(path);
    return { detector: () => detectorOn(runtime, session) };
  } catch {
    return undefined;
  }
}

function detectorOn(runtime: Runtime, session: Session): SpeechDetector {
  const rate = new runtime.Tensor("int64", BigInt64Array.from([BigInt(VOICE_INPUT_RATE)]), []);
  let state = new Float32Array(2 * 128);
  let context = new Float32Array(CONTEXT);
  let pending: number[] = [];
  let over = 0;
  let speaking = false;
  let line: Promise<unknown> = Promise.resolve();

  const read = async (pcm: Buffer, scored?: (score: number) => void): Promise<boolean> => {
    let highest: number | undefined;
    for (let i = 0; i + 1 < pcm.length; i += 2) pending.push(pcm.readInt16LE(i) / 32_768);
    let heard = speaking;
    while (pending.length >= WINDOW) {
      const input = new Float32Array(CONTEXT + WINDOW);
      input.set(context);
      input.set(pending.slice(0, WINDOW), CONTEXT);
      pending = pending.slice(WINDOW);
      const out = await session.run({
        input: new runtime.Tensor("float32", input, [1, CONTEXT + WINDOW]),
        state: new runtime.Tensor("float32", state, [2, 1, 128]),
        sr: rate,
      });
      const next = out.stateN?.data;
      const output = out.output?.data;
      if (!(next instanceof Float32Array) || !(output instanceof Float32Array))
        throw new Error("the speech model answered without its outputs");
      state = new Float32Array(next);
      context = input.slice(WINDOW);
      const chance = output[0] ?? 0;
      highest = Math.max(highest ?? 0, chance);
      over = chance >= START ? over + 1 : 0;
      if (!speaking && over >= IN_A_ROW) speaking = true;
      else if (speaking && chance < GO_ON) speaking = false;
      heard ||= speaking;
    }
    if (highest !== undefined) scored?.(highest);
    return heard;
  };

  return {
    hears(pcm, scored) {
      const next = line.then(() => read(pcm, scored));
      line = next.catch(() => {});
      return next;
    },
  };
}
