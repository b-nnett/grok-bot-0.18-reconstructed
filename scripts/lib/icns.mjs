// Minimal ICNS reader.
//
// The upstream macOS bundle ships its icon only as `icon.icns`. Linux desktop
// entries need PNGs in the hicolor theme, and ImageMagick on Ubuntu has no ICNS
// decode delegate, so the container is parsed directly.
//
// ICNS layout: "icns", big-endian total length, then a flat sequence of
// {4-byte OSType, big-endian entry length including this 8-byte header, data}.
// Retina-era entries embed a complete PNG; older ones hold raw/RLE bitmaps or
// JPEG-2000, which are ignored here because every modern icon carries PNGs.

import { readFile } from "node:fs/promises";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Width from the PNG IHDR chunk, which is always the first chunk. */
function pngWidth(data) {
  return data.readUInt32BE(16);
}

export async function readIcnsPngEntries(icnsPath) {
  const bytes = await readFile(icnsPath);
  if (bytes.length < 8 || bytes.toString("ascii", 0, 4) !== "icns") {
    throw new Error(`Not an ICNS container: ${icnsPath}`);
  }
  const declared = bytes.readUInt32BE(4);
  const end = Math.min(declared, bytes.length);
  const entries = [];
  let offset = 8;
  while (offset + 8 <= end) {
    const type = bytes.toString("ascii", offset, offset + 4);
    const length = bytes.readUInt32BE(offset + 4);
    // A zero or short length would not advance the cursor; stop rather than spin.
    if (length < 8 || offset + length > end) break;
    const data = bytes.subarray(offset + 8, offset + length);
    if (data.length > PNG_MAGIC.length && data.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
      entries.push({ type, width: pngWidth(data), data });
    }
    offset += length;
  }
  return entries;
}

/** The highest-resolution embedded PNG, which every other size is derived from. */
export async function largestIcnsPng(icnsPath) {
  const entries = await readIcnsPngEntries(icnsPath);
  if (entries.length === 0) throw new Error(`No embedded PNG icons found in ${icnsPath}`);
  return entries.reduce((best, entry) => (entry.width > best.width ? entry : best));
}
