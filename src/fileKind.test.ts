import { expect, test } from 'vitest';
import { kindOf } from './fileKind.ts';

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));

test('tells files by their first bytes', () => {
  expect(kindOf(bytes('%PDF-1.7\n'))).toBe('pdf');
  expect(kindOf(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('png');
  expect(kindOf(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
  expect(kindOf(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '))).toBe('webp');
  expect(kindOf(bytes('%PDX-1.7'))).toBeNull();
  expect(kindOf(new Uint8Array(0))).toBeNull();
  expect(kindOf(new TextEncoder().encode('Just some text, named score.pdf'))).toBeNull();
  expect(kindOf(bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt '))).toBeNull();
});
