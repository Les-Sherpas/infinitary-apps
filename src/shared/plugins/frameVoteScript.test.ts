import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FRAME_VOTE_AUTHOR_SCRIPT, FRAME_VOTE_AUTHOR_SHA256 } from "./frameVoteScript";

const sha256 = (text: string) =>
  `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`;

describe("the author's vote drawing", () => {
  // A shared card's frame in the app names the author form by this pin (docs/card-links.md, "What came in from the
  // link"); a pin that moved would leave the counts undrawn under the frame's policy.
  it("pins the CSP hash to the exact author script text", () => {
    expect(sha256(FRAME_VOTE_AUTHOR_SCRIPT)).toBe(FRAME_VOTE_AUTHOR_SHA256);
  });
});
