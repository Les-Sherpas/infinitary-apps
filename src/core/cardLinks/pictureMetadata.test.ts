import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { withoutMetadata } from "./pictureMetadata";

/**
 * A shared card's pictures lose their hidden metadata (INF-14427's plan, part 3: "pictures lose hidden metadata").
 * The fixtures are a macOS screenshot, which carries Exif and an XMP text chunk, and the JPEG macOS's own converter
 * made from it, which carries Exif and a Photoshop segment beside JFIF and a color profile.
 */

const PICTURES = join(import.meta.dirname, "../../../tests/fixtures/pictures");
const png = readFileSync(join(PICTURES, "screenshot-with-exif.png"));
const jpeg = readFileSync(join(PICTURES, "screenshot-with-exif.jpg"));

/** A PNG's chunks, as type and whole bytes, in file order. */
function pngChunks(bytes: Buffer): { type: string; bytes: Buffer }[] {
  const chunks: { type: string; bytes: Buffer }[] = [];
  for (let at = 8; at + 12 <= bytes.length; ) {
    const end = at + 12 + bytes.readUInt32BE(at);
    chunks.push({ type: bytes.toString("latin1", at + 4, at + 8), bytes: bytes.subarray(at, end) });
    at = end;
  }
  return chunks;
}

/** A JPEG's segments before its scan, each named by its marker and, for APP segments, the name that opens it. */
function jpegSegments(bytes: Buffer): { names: string[]; scan: Buffer } {
  const names: string[] = [];
  for (let at = 2; at + 4 <= bytes.length; ) {
    const marker = bytes[at + 1] ?? 0;
    const length = bytes.readUInt16BE(at + 2);
    if (marker === 0xda) return { names, scan: bytes.subarray(at) };
    const app = marker >= 0xe0 && marker <= 0xef;
    names.push(
      app
        ? `APP${marker - 0xe0} ${bytes.toString("latin1", at + 4, at + 4 + 11).split("\0")[0]}`
        : marker.toString(16),
    );
    at += 2 + length;
  }
  return { names, scan: Buffer.alloc(0) };
}

describe("a shared card's picture without its hidden metadata", () => {
  it("drops a PNG's Exif and text chunks and keeps the image, its color profile and the rest byte for byte", () => {
    expect(pngChunks(png).map((chunk) => chunk.type)).toEqual([
      "IHDR",
      "iCCP",
      "eXIf",
      "iTXt",
      "IDAT",
      "IEND",
    ]);
    const clean = withoutMetadata(png, "image/png");
    if (!clean) throw new Error("the screenshot was refused");
    expect(clean.subarray(0, 8)).toEqual(png.subarray(0, 8));
    const kept = pngChunks(clean);
    expect(kept.map((chunk) => chunk.type)).toEqual(["IHDR", "iCCP", "IDAT", "IEND"]);
    const before = pngChunks(png);
    for (const chunk of kept)
      expect(chunk.bytes).toEqual(before.find((one) => one.type === chunk.type)?.bytes);
    expect(clean.includes("xmpmeta")).toBe(false);
  });

  it("drops a JPEG's Exif and Photoshop segments and keeps JFIF, its color profile and the scan unchanged", () => {
    expect(jpegSegments(jpeg).names.filter((name) => name.startsWith("APP"))).toEqual([
      "APP0 JFIF",
      "APP1 Exif",
      "APP13 Photoshop 3",
      "APP2 ICC_PROFILE",
    ]);
    const clean = withoutMetadata(jpeg, "image/jpeg");
    if (!clean) throw new Error("the converted screenshot was refused");
    const { names, scan } = jpegSegments(clean);
    expect(names.filter((name) => name.startsWith("APP"))).toEqual([
      "APP0 JFIF",
      "APP2 ICC_PROFILE",
    ]);
    expect(scan).toEqual(jpegSegments(jpeg).scan);
  });

  it("leaves out bytes that are not a whole picture of their kind", () => {
    expect(withoutMetadata(png.subarray(0, png.length - 20), "image/png")).toBeUndefined();
    expect(withoutMetadata(jpeg, "image/png")).toBeUndefined();
  });
});
