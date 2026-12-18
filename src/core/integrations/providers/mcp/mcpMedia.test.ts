import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { allowIntegrationReads } from "../../../../../tests/helpers/integrationApprovals";
import {
  CAPTURE_TOOL,
  CAPTURE_WORDS,
  EXPORT_URI,
  SCREEN_URI,
} from "../../../../../tests/helpers/mcpPictureStandIn";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { hostEnv } from "../../../hostEnv";
import { handoverFileName } from "../../../tasks/handoverFiles";
import { atUtilityQos } from "../../../utilityQos";
import type { IntegrationCaller } from "../../binding";
import type { IntegrationRow } from "../../connectionNames";
import { ANSWER_MEDIA_BYTES, answerWithMedia } from "../../deliveredFile";
import { IntegrationSettingsStore, IntegrationsService } from "../../index";
import { MCP_READ_RESOURCE, mcpIntegration } from "./mcpIntegration";

/**
 * Outside request #1957: "A connected MCP tool returns an image content
 * block. Infinitary replaces it with the text `[image image/png, not
 * shown]`... Expected: the picture reaches the model, or is saved as a file
 * the agent can open." A crewmate's call saves each picture, sound and blob
 * into its hand-over folder and reads its name, type, size and path; a
 * caller with no folder keeps the words.
 */

vi.setConfig({ testTimeout: 20_000 });
vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const STAND_IN = resolve(__dirname, "../../../../../tests/helpers/mcpPictureStandIn.ts");
const PICTURE = resolve(
  __dirname,
  "../../../../../tests/fixtures/before-after-pictures/00e96c8e54d3aec9.png",
);
const SOUND = resolve(__dirname, "../../../../../tests/fixtures/sound/tone.wav");
const TASK = "task-capture";
const crewmate = { kind: "task", taskId: TASK } as const;
const REASON = "Look at the page the captain named.";

const opened: IntegrationsService[] = [];
afterEach(async () => {
  for (const service of opened.splice(0)) await service.dispose();
});

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** A service with the MCP binding and a hand-over folder kept as the host keeps one (`handoverFileName`). */
async function pictures(era: "legacy" | "modern", refusal?: string) {
  const root = scratchDir("mcp-media-");
  const handover = join(root, "handover");
  let service: IntegrationsService | undefined;
  service = new IntegrationsService({
    bindings: [
      mcpIntegration({
        root,
        env: () => hostEnv(),
        belowUi: (file, args) => atUtilityQos(file, args),
        cwd: () => root,
        version: "0.0.0-test",
        changed: () => service?.changed(),
      }),
    ],
    store: new IntegrationSettingsStore(root),
    asks: { keep: () => {}, take: () => ({ refused: "not taken here" }), record: () => {} },
    files: {
      refusal: () => refusal,
      save: async (_taskId, name, bytes) => {
        const file = handoverFileName(name, sha(bytes));
        mkdirSync(handover, { recursive: true });
        writeFileSync(join(handover, file), bytes);
        return { file, path: join(handover, file) };
      },
    },
  });
  opened.push(service);
  await service.add("mcp", {
    name: "Pictures",
    runs: `'${process.execPath}' '${STAND_IN}' ${era} '${PICTURE}' '${SOUND}'`,
  });
  allowIntegrationReads(service);
  const saved = () => {
    try {
      return readdirSync(handover).sort();
    } catch {
      return [];
    }
  };
  return { service, handover, saved };
}

/** What a saved item reads in the answer, from the bytes the server sent and the folder it went to. */
function savedWords(said: string, name: string, type: string, bytes: Buffer, handover: string) {
  const path = join(handover, handoverFileName(name, sha(bytes)));
  return `[${said}, saved into your hand-over folder: ${JSON.stringify({ name, type, size: bytes.length, path })}]`;
}

describe.each(["legacy", "modern"] as const)("an MCP answer's media, %s server", (era) => {
  it("saves a tool's picture, sound and embedded blob for a crewmate, byte for byte, and names each", async () => {
    const { service, handover, saved } = await pictures(era);
    const picture = readFileSync(PICTURE);
    const sound = readFileSync(SOUND);

    const answer = await service.call(crewmate, "Pictures", CAPTURE_TOOL, {}, REASON);

    expect(answer.refused).toBeUndefined();
    expect(answer.text).toBe(
      [
        CAPTURE_WORDS,
        savedWords(
          "image image/png",
          `${CAPTURE_TOOL}-image-1.png`,
          "image/png",
          picture,
          handover,
        ),
        savedWords("audio audio/wav", `${CAPTURE_TOOL}-audio-2.wav`, "audio/wav", sound, handover),
        savedWords(`image/png at ${EXPORT_URI}`, "page.png", "image/png", picture, handover),
      ].join("\n"),
    );
    const files = saved();
    expect(files).toHaveLength(3);
    for (const file of files) {
      const bytes = readFileSync(join(handover, file));
      expect(bytes.equals(file.endsWith(".wav") ? sound : picture)).toBe(true);
    }
  });

  it("saves a resource read's blob for a crewmate", async () => {
    const { service, handover, saved } = await pictures(era);
    const picture = readFileSync(PICTURE);

    const answer = await service.call(
      crewmate,
      "Pictures",
      MCP_READ_RESOURCE,
      { uri: SCREEN_URI },
      REASON,
    );

    expect(answer.text).toBe(
      savedWords(`image/png at ${SCREEN_URI}`, "latest.png", "image/png", picture, handover),
    );
    expect(saved()).toEqual([handoverFileName("latest.png", sha(picture))]);
    expect(readFileSync(join(handover, saved()[0] ?? "")).equals(picture)).toBe(true);
  });
});

describe("an MCP answer's media for a caller that cannot keep it", () => {
  it("tells the first mate a crewmate's call would save it, and saves nothing", async () => {
    const { service, saved } = await pictures("modern");

    const answer = await service.call({ kind: "firstmate" }, "Pictures", CAPTURE_TOOL, {}, REASON);

    expect(answer.text).toContain(
      "[image image/png, not shown; a crewmate's call saves it into its hand-over folder]",
    );
    expect(saved()).toEqual([]);
  });

  it("gives a crewmate whose folder refuses files the refusal, and saves nothing", async () => {
    const refusal = "this task is not running, so it has no hand-over folder to save into.";
    const { service, saved } = await pictures("modern", refusal);

    const answer = await service.call(crewmate, "Pictures", CAPTURE_TOOL, {}, REASON);

    expect(answer.text).toContain(`[image image/png, not saved: ${refusal}]`);
    expect(saved()).toEqual([]);
  });
});

describe("answerWithMedia", () => {
  it("saves nothing past the cap and says how large it was", async () => {
    let saves = 0;
    const files = {
      refusal: () => undefined,
      save: async () => {
        saves += 1;
        return { file: "never", path: "never" };
      },
    };
    const bytes = Buffer.alloc(ANSWER_MEDIA_BYTES + 1);
    const caller: IntegrationCaller = crewmate;

    const text = await answerWithMedia(
      { files },
      // Nothing past the cap is saved, so the row's fence is never read.
      {} as IntegrationRow,
      caller,
      false,
      [{ name: "big.png", type: "image/png", bytes, said: "image image/png" }],
    );

    expect(text).toBe(
      "[image image/png, 26 MB, past the 25 MB an answer's file may hold, so not saved]",
    );
    expect(saves).toBe(0);
  });
});
