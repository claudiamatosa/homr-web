import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from 'vitest';
import { claimedSize } from './pictureSize.ts';

const made = (type: 'image/png' | 'image/jpeg' | 'image/webp') =>
  new Uint8Array(createCanvas(321, 123).toBuffer(type as 'image/png'));
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

test.each([
  ['png', 'image/png'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
] as const)('finds the size of a %s', (kind, type) => {
  expect(claimedSize(made(type), kind)).toEqual([321, 123]);
});

test('finds the size of a JPEG after other segments', () => {
  const jpeg = made('image/jpeg');
  const comment = Uint8Array.of(0xff, 0xfe, 0x00, 0x04, 0x68, 0x69);
  expect(claimedSize(Uint8Array.of(...jpeg.subarray(0, 2), ...comment, ...jpeg.subarray(2)), 'jpeg')).toEqual([
    321, 123,
  ]);
});

test('finds the size of each layout of WebP', () => {
  const start = [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP')];
  // Extended: flags, then width and height, each less one, in 3 bytes.
  const extended = [...ascii('VP8X'), 10, 0, 0, 0, 0, 0, 0, 0, 0x2f, 0x75, 0, 0x0f, 0x27, 0];
  expect(claimedSize(Uint8Array.of(...start, ...extended), 'webp')).toEqual([30_000, 10_000]);
  // Lossless: a signature byte, then 14 bits each for width and height, less one. 299 and 199 here.
  const bits = 299 | (199 << 14);
  const lossless = [...ascii('VP8L'), 0, 0, 0, 0, 0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, bits >> 24];
  expect(claimedSize(Uint8Array.of(...start, ...lossless, 0, 0, 0, 0, 0), 'webp')).toEqual([300, 200]);
  // Lossy: a frame tag, a start code, then width and height in 2 bytes each.
  const lossy = [...ascii('VP8 '), 0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0x01, 0xf0, 0x00];
  expect(claimedSize(Uint8Array.of(...start, ...lossy), 'webp')).toEqual([320, 240]);
});

test.each([
  [
    'a PNG that stops before its header ends',
    'png',
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0),
  ],
  [
    'a PNG that starts with another chunk',
    'png',
    Uint8Array.of(...made('image/png').subarray(0, 12), ...ascii('IDAT'), ...new Array(12).fill(1)),
  ],
  ['a PNG with no width', 'png', Uint8Array.of(...made('image/png').subarray(0, 16), 0, 0, 0, 0, 0, 0, 0, 9)],
  ['a JPEG with no frame header', 'jpeg', Uint8Array.of(0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0, 0, 0)],
  ['a JPEG with a segment of no length', 'jpeg', Uint8Array.of(0xff, 0xd8, 0xff, 0xfe, 0, 0, 0, 0, 0, 0)],
  [
    'a JPEG with an unknown segment before its frame header',
    'jpeg',
    Uint8Array.of(0xff, 0xd8, 0xff, 0xf0, 0, 2, 0xff, 0xc0, 0, 17, 8, 0, 9, 0, 9, 3, 0, 0, 0),
  ],
  ['a JPEG that stops in its frame header', 'jpeg', Uint8Array.of(0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0)],
  [
    'a WebP of an unknown layout',
    'webp',
    Uint8Array.of(...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8?'), ...new Array(20).fill(1)),
  ],
] as const)('finds no size in %s', (_, kind, bytes) => {
  expect(claimedSize(bytes, kind)).toBeNull();
});
