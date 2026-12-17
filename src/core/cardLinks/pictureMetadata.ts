/**
 * A card picture without its hidden metadata (docs/card-links.md, "The copy"): the copy shared as a link carries what
 * the picture shows and how to draw it, never the camera, place, time, comments or editing history a file can hold.
 * Each format keeps only the parts named here and drops every other, so a part this file has never heard of goes too,
 * and nothing after the picture's own end leaves: a phone's second image or motion-photo video sits there. Of the
 * Exif, only the orientation stays, written fresh, so a phone photo stands the way it does in the app. The pixels are
 * never decoded or changed. Undefined for bytes that are not a whole picture of their format, which the copy then
 * leaves out.
 */

const EXIF_ORIENTATION = 0x0112;

/** The orientation an Exif block (a TIFF header and its first directory) records, when it is not the upright 1. */
function orientationIn(tiff: Buffer): number | undefined {
  if (tiff.length < 8) return undefined;
  const order = tiff.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return undefined;
  const little = order === "II";
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const directory = u32(4);
  if (directory + 2 > tiff.length) return undefined;
  const count = u16(directory);
  for (let entry = 0; entry < count; entry++) {
    const at = directory + 2 + entry * 12;
    if (at + 12 > tiff.length) return undefined;
    if (u16(at) !== EXIF_ORIENTATION) continue;
    const value = u16(at + 8);
    return value >= 2 && value <= 8 ? value : undefined;
  }
  return undefined;
}

/** An Exif block holding the orientation alone: a big-endian TIFF header and one directory of one entry. */
function orientationOnly(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("MM", 0, "latin1");
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(EXIF_ORIENTATION, 10);
  // A SHORT (type 3), one of them, its value in the entry's first two bytes.
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(orientation, 18);
  return tiff;
}

const EXIF_NAME = Buffer.from("Exif\0\0", "latin1");

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/**
 * The PNG chunks drawing needs: the image and its palette, transparency, color space and pixel density, and an
 * animated PNG's frames. Text (tEXt, zTXt, iTXt), Exif (eXIf) and the time (tIME) are the metadata dropped.
 */
const PNG_KEPT = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
  "iCCP",
  "cICP",
  "sBIT",
  "pHYs",
  "bKGD",
  "acTL",
  "fcTL",
  "fdAT",
]);

function stripPng(bytes: Buffer): Buffer | undefined {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return undefined;
  const parts: Buffer[] = [PNG_SIGNATURE];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (end > bytes.length) return undefined;
    if (PNG_KEPT.has(type)) parts.push(bytes.subarray(offset, end));
    offset = end;
    if (type === "IEND") return Buffer.concat(parts);
  }
  return undefined;
}

/** A JPEG's application segments the picture needs: JFIF (APP0), the color profile (APP2 `ICC_PROFILE`) and Adobe's color transform (APP14). */
function keptJpegApp(marker: number, segment: Buffer): boolean {
  if (marker === 0xe0 || marker === 0xee) return true;
  return marker === 0xe2 && segment.toString("latin1", 4, 15) === "ICC_PROFILE";
}

/** The Exif segment (APP1) carrying only `orientation`. */
function jpegOrientation(orientation: number): Buffer {
  const payload = Buffer.concat([EXIF_NAME, orientationOnly(orientation)]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/** Where a scan's entropy-coded data ends: the next marker that is not a stuffed byte or a restart. */
function scanEnd(bytes: Buffer, from: number): number {
  for (let at = from; at + 1 < bytes.length; at++) {
    if (bytes[at] !== 0xff) continue;
    const next = bytes[at + 1] ?? 0;
    if (next !== 0x00 && next !== 0xff && (next < 0xd0 || next > 0xd7)) return at;
  }
  return bytes.length;
}

function stripJpeg(bytes: Buffer): Buffer | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  const parts: Buffer[] = [bytes.subarray(0, 2)];
  let offset = 2;
  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) return undefined;
    const marker = bytes[offset + 1] ?? 0;
    // Fill bytes before a marker.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    // End of image: whatever follows - a second image, a video - is not this picture.
    if (marker === 0xd9) {
      parts.push(bytes.subarray(offset, offset + 2));
      return Buffer.concat(parts);
    }
    if (offset + 4 > bytes.length) return undefined;
    const length = bytes.readUInt16BE(offset + 2);
    const end = offset + 2 + length;
    if (length < 2 || end > bytes.length) return undefined;
    const segment = bytes.subarray(offset, end);
    // Start of scan: its header, then the entropy-coded data up to the next marker; a progressive picture has several.
    if (marker === 0xda) {
      const dataEnd = scanEnd(bytes, end);
      parts.push(bytes.subarray(offset, dataEnd));
      offset = dataEnd;
      continue;
    }
    const app = marker >= 0xe0 && marker <= 0xef;
    const comment = marker === 0xfe;
    if (marker === 0xe1 && segment.subarray(4, 10).equals(EXIF_NAME)) {
      const orientation = orientationIn(segment.subarray(10));
      if (orientation !== undefined) parts.push(jpegOrientation(orientation));
    } else if ((!app && !comment) || (app && keptJpegApp(marker, segment))) parts.push(segment);
    offset = end;
  }
  return undefined;
}

/**
 * The WebP chunks drawing needs: the image, its alpha, animation and color profile. XMP is dropped, and EXIF is
 * replaced by one holding the orientation alone, or dropped when the picture is upright.
 */
const WEBP_KEPT = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);
/** VP8X's flags for EXIF and XMP chunks, cleared with the chunks they name. */
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

function stripWebp(bytes: Buffer): Buffer | undefined {
  if (
    bytes.length < 12 ||
    bytes.toString("latin1", 0, 4) !== "RIFF" ||
    bytes.toString("latin1", 8, 12) !== "WEBP"
  )
    return undefined;
  const chunks: Buffer[] = [];
  let exif: Buffer | undefined;
  let offset = 12;
  const riffEnd = Math.min(bytes.length, 8 + bytes.readUInt32LE(4));
  while (offset + 8 <= riffEnd) {
    const type = bytes.toString("latin1", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    // Each chunk is padded to an even length.
    const end = offset + 8 + size + (size % 2);
    if (offset + 8 + size > riffEnd) return undefined;
    if (type === "EXIF") {
      const orientation = orientationIn(bytes.subarray(offset + 8, offset + 8 + size));
      if (orientation !== undefined) {
        const tiff = orientationOnly(orientation);
        const head = Buffer.alloc(8);
        head.write("EXIF", 0, "latin1");
        head.writeUInt32LE(tiff.length, 4);
        exif = Buffer.concat([head, tiff]);
        chunks.push(exif);
      }
    } else if (WEBP_KEPT.has(type))
      chunks.push(Buffer.from(bytes.subarray(offset, Math.min(end, riffEnd))));
    offset = end;
  }
  if (chunks.length === 0) return undefined;
  const extended = chunks.find((chunk) => chunk.toString("latin1", 0, 4) === "VP8X");
  if (extended && extended.length > 8)
    extended[8] = ((extended[8] ?? 0) & ~(VP8X_EXIF | VP8X_XMP)) | (exif ? VP8X_EXIF : 0);
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(4 + body.length, 4);
  head.write("WEBP", 8, "latin1");
  return Buffer.concat([head, body]);
}

export function withoutMetadata(bytes: Buffer, contentType: string): Buffer | undefined {
  if (contentType === "image/png") return stripPng(bytes);
  if (contentType === "image/jpeg") return stripJpeg(bytes);
  if (contentType === "image/webp") return stripWebp(bytes);
  return undefined;
}
