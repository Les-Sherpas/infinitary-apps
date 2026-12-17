/**
 * A card picture without its hidden metadata (docs/card-links.md, "The copy"): the copy shared as a link carries what
 * the picture shows and how to draw it, never the camera, place, time, comments or editing history a file can hold.
 * Each format keeps only the parts named here and drops every other, so a part this file has never heard of goes too.
 * The pixels are never decoded or changed. Undefined for bytes that are not a whole picture of their format, which the
 * copy then leaves out.
 */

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

function stripJpeg(bytes: Buffer): Buffer | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  const parts: Buffer[] = [bytes.subarray(0, 2)];
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return undefined;
    const marker = bytes[offset + 1] ?? 0;
    // Fill bytes before a marker.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    const length = bytes.readUInt16BE(offset + 2);
    const end = offset + 2 + length;
    if (length < 2 || end > bytes.length) return undefined;
    const segment = bytes.subarray(offset, end);
    // Start of scan: the entropy-coded data and everything after it are the picture itself, kept as they are.
    if (marker === 0xda) {
      parts.push(bytes.subarray(offset));
      return Buffer.concat(parts);
    }
    const app = marker >= 0xe0 && marker <= 0xef;
    const comment = marker === 0xfe;
    if ((!app && !comment) || (app && keptJpegApp(marker, segment))) parts.push(segment);
    offset = end;
  }
  return undefined;
}

/** The WebP chunks drawing needs: the image, its alpha, animation and color profile. EXIF and XMP are dropped. */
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
  let offset = 12;
  const riffEnd = Math.min(bytes.length, 8 + bytes.readUInt32LE(4));
  while (offset + 8 <= riffEnd) {
    const type = bytes.toString("latin1", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    // Each chunk is padded to an even length.
    const end = offset + 8 + size + (size % 2);
    if (offset + 8 + size > riffEnd) return undefined;
    if (WEBP_KEPT.has(type)) {
      const chunk = Buffer.from(bytes.subarray(offset, Math.min(end, riffEnd)));
      if (type === "VP8X" && chunk.length > 8) chunk[8] = (chunk[8] ?? 0) & ~(VP8X_EXIF | VP8X_XMP);
      chunks.push(chunk);
    }
    offset = end;
  }
  if (chunks.length === 0) return undefined;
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
