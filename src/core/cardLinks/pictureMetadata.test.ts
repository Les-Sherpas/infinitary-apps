import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { withoutMetadata } from "./pictureMetadata";

/**
 * A shared card's pictures lose their hidden metadata (INF-14427's plan, part 3: "pictures lose hidden metadata").
 * The fixtures are a macOS screenshot, which carries Exif and an XMP text chunk, and the JPEG macOS's own converter
 * made from it, which carries Exif and a Photoshop segment beside JFIF and a color profile. The phone photos are the
 * screenshot written by macOS's ImageIO as an iPhone writes one - turned sideways (orientation 6), with its make, model
 * and place - once as a JPEG followed by a second image, as a phone's multi-picture or motion photo carries one, and
 * once as a WebP by the cwebp encoder keeping all its metadata.
 */

const PICTURES = join(import.meta.dirname, "../../../tests/fixtures/pictures");
const png = readFileSync(join(PICTURES, "screenshot-with-exif.png"));
const jpeg = readFileSync(join(PICTURES, "screenshot-with-exif.jpg"));
const phoneJpeg = readFileSync(join(PICTURES, "phone-photo-with-second-image.jpg"));
const phoneWebp = readFileSync(join(PICTURES, "phone-photo-with-exif.webp"));
/** The phone JPEG's own picture, before the second image that follows it in the file. */
const PHONE_JPEG_PICTURE_BYTES = 4562;
/** The camera model the phone photos' Exif names; their color profile names Apple too, so the make is not checked. */
const PHONE_WORDS = ["iPhone 15 Pro"];

/** The tags an Exif block's first directory holds, each with its first value, read either byte order. */
function exifTags(tiff: Buffer): Map<number, number> {
  const little = tiff.toString("latin1", 0, 2) === "II";
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const directory = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  const tags = new Map<number, number>();
  for (let entry = 0; entry < u16(directory); entry++) {
    const at = directory + 2 + entry * 12;
    tags.set(u16(at), u16(at + 8));
  }
  return tags;
}

/** Exif's orientation tag; the phone photos' value 6 is sideways, turned a quarter clockwise to stand. */
const ORIENTATION = 0x0112;

/** A WebP's chunks, as type and whole bytes, in file order. */
function webpChunks(bytes: Buffer): { type: string; bytes: Buffer }[] {
  const chunks: { type: string; bytes: Buffer }[] = [];
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = bytes.readUInt32LE(at + 4);
    chunks.push({
      type: bytes.toString("latin1", at, at + 4),
      bytes: bytes.subarray(at, at + 8 + size),
    });
    at += 8 + size + (size % 2);
  }
  return chunks;
}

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

  it("cuts a phone JPEG at its own end, so the second image after it never leaves, and keeps only its orientation", () => {
    expect(phoneJpeg.subarray(PHONE_JPEG_PICTURE_BYTES)).toEqual(jpeg);
    const clean = withoutMetadata(phoneJpeg, "image/jpeg");
    if (!clean) throw new Error("the phone photo was refused");
    expect(clean.subarray(clean.length - 2)).toEqual(Buffer.from([0xff, 0xd9]));
    expect(clean.length).toBeLessThan(PHONE_JPEG_PICTURE_BYTES);
    expect(jpegSegments(clean).scan).toEqual(
      jpegSegments(phoneJpeg.subarray(0, PHONE_JPEG_PICTURE_BYTES)).scan,
    );
    expect(jpegSegments(clean).names.filter((name) => name.startsWith("APP"))).toEqual([
      "APP0 JFIF",
      "APP1 Exif",
      "APP2 ICC_PROFILE",
    ]);
    const exifAt = clean.indexOf("Exif\0\0", 0, "latin1");
    expect([...exifTags(clean.subarray(exifAt + 6))]).toEqual([[ORIENTATION, 6]]);
    for (const word of PHONE_WORDS) {
      expect(phoneJpeg.includes(word)).toBe(true);
      expect(clean.includes(word)).toBe(false);
    }
  });

  it("keeps a phone WebP's image and color profile, and of its EXIF only the orientation", () => {
    expect(webpChunks(phoneWebp).map((chunk) => chunk.type)).toEqual([
      "VP8X",
      "ICCP",
      "VP8 ",
      "EXIF",
    ]);
    const clean = withoutMetadata(phoneWebp, "image/webp");
    if (!clean) throw new Error("the phone WebP was refused");
    const kept = webpChunks(clean);
    expect(kept.map((chunk) => chunk.type)).toEqual(["VP8X", "ICCP", "VP8 ", "EXIF"]);
    for (const type of ["ICCP", "VP8 "])
      expect(kept.find((chunk) => chunk.type === type)?.bytes).toEqual(
        webpChunks(phoneWebp).find((chunk) => chunk.type === type)?.bytes,
      );
    // VP8X's flags: a color profile (0x20) and EXIF (0x08), no XMP (0x04).
    expect(kept[0]?.bytes[8]).toBe(0x28);
    expect([...exifTags(kept[3]?.bytes.subarray(8) ?? Buffer.alloc(0))]).toEqual([
      [ORIENTATION, 6],
    ]);
    expect(clean.readUInt32LE(4)).toBe(clean.length - 8);
    for (const word of PHONE_WORDS) {
      expect(phoneWebp.includes(word)).toBe(true);
      expect(clean.includes(word)).toBe(false);
    }
  });

  it("leaves out bytes that are not a whole picture of their kind", () => {
    expect(withoutMetadata(png.subarray(0, png.length - 20), "image/png")).toBeUndefined();
    expect(withoutMetadata(jpeg, "image/png")).toBeUndefined();
  });
});
