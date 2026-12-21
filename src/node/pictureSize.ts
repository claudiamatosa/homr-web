/**
 * The width and height a picture claims, read from the first bytes without decoding it. A small file can claim a
 * huge picture, and decoding it takes memory for every pixel, so the size is checked before the decoder runs.
 */
import type { FileKind } from '../fileKind.ts';

type Size = [width: number, height: number];

const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32be = (b: Uint8Array, at: number) => u16be(b, at) * 0x10000 + u16be(b, at + 2);
const named = (b: Uint8Array, at: number, name: string) => [...name].every((c, i) => b[at + i] === c.charCodeAt(0));

/** IHDR is always the first chunk: the width and height follow the 8 bytes of signature and 8 of chunk header. */
function png(b: Uint8Array): Size | null {
  if (b.length < 24 || !named(b, 12, 'IHDR')) return null;
  return [u32be(b, 16), u32be(b, 20)];
}

/** The size is in the first frame header (SOF), which comes before the picture data (SOS). */
function jpeg(b: Uint8Array): Size | null {
  let at = 2;
  while (at + 3 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return at + 8 < b.length ? [u16be(b, at + 7), u16be(b, at + 5)] : null;
    // Only segments every decoder skips the same way: tables, restart interval, comments and application data.
    const isSkipped =
      marker === 0xc4 ||
      marker === 0xcc ||
      marker === 0xdb ||
      marker === 0xdd ||
      marker === 0xfe ||
      marker >> 4 === 0xe;
    const length = u16be(b, at + 2);
    if (!isSkipped || length < 2) return null;
    at += 2 + length;
  }
  return null;
}

/** The first chunk shows which of the three layouts follows. */
function webp(b: Uint8Array): Size | null {
  if (b.length < 30) return null;
  if (named(b, 12, 'VP8X')) return [1 + u24le(b, 24), 1 + u24le(b, 27)];
  if (named(b, 12, 'VP8 ')) {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return [u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff];
  }
  if (named(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null;
    const bits = u24le(b, 21) + b[24] * 0x1000000;
    return [1 + (bits & 0x3fff), 1 + (Math.floor(bits / 0x4000) & 0x3fff)];
  }
  return null;
}

/** Null when the size can't be found, which a caller must treat as a file that can't be read. */
export function claimedSize(bytes: Uint8Array, kind: Exclude<FileKind, 'pdf'>): Size | null {
  const size = kind === 'png' ? png(bytes) : kind === 'jpeg' ? jpeg(bytes) : webp(bytes);
  return size && size[0] > 0 && size[1] > 0 ? size : null;
}
