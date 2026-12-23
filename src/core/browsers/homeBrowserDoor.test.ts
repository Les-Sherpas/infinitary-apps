import { generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type BrowserFrameServer, HomeBrowserDoor } from "./homeBrowserDoor";

// The captain's choice on the browser door's review (2026-12-22): cards, pictures and panels draw
// in a paired browser, whose frames are its own only while it is paired.

function publicKey(): string {
  return generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64url");
}

describe("HomeBrowserDoor frames", () => {
  it("serves frames to a paired browser alone, and forgets them once it is removed", async () => {
    const home = new HomeBrowserDoor({
      dir: join(scratchDir("home-browser-frames-"), "browsers"),
      tailscaleCommand: Promise.resolve(null),
      allows: () => true,
      emit: () => {},
      onProblem: () => {},
    });
    const forgotten: string[] = [];
    const frames: BrowserFrameServer = {
      keyOf: () => "A".repeat(32),
      mount: async () => ({ refused: "not-served-now" }),
      unmount: () => {},
      forget: (id) => forgotten.push(id),
    };
    try {
      home.attachFrames(frames);
      const { code } = home.pairing.invite();
      const claim = home.pairing.claim({ code, publicKey: publicKey(), name: "Chrome on a Mac" });
      if (!claim.ok) throw new Error(`refused: ${claim.refused}`);
      expect(home.framesFor(claim.browserId)).toBe(frames);
      expect(home.framesFor("browser-00000000-0000-4000-8000-000000000000")).toBeNull();

      home.pairing.remove(claim.browserId);
      expect(forgotten).toEqual([claim.browserId]);
      expect(home.framesFor(claim.browserId)).toBeNull();
    } finally {
      await home.pairing.saved();
      home.close();
    }
  });
});
