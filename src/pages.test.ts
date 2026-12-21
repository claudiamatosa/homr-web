import { afterEach, expect, test, vi } from 'vitest';
import { LIMITS, openPdf } from './pages.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('puts console.warn back when getDocument throws at once', () => {
  // The fonts of a worker, which PDF.js is given; a Node test has no worker.
  vi.stubGlobal('self', { fonts: {} });
  const before = console.warn;
  const failing = (() => {
    throw new Error('getDocument failed at once');
  }) as unknown as Parameters<typeof openPdf>[0];
  expect(() => openPdf(failing, new Uint8Array(), '/pdfjs/')).toThrow('getDocument failed at once');
  expect(console.warn).toBe(before);
});

test('opens every PDF with the limit on the pixels of an image', () => {
  vi.stubGlobal('self', { fonts: {} });
  const given: Record<string, unknown>[] = [];
  const fake = ((options: Record<string, unknown>) => {
    given.push(options);
    return { destroy: async () => {} };
  }) as unknown as Parameters<typeof openPdf>[0];
  const before = console.warn;
  const { close } = openPdf(fake, new Uint8Array(), '/pdfjs/');
  expect(given[0]).toMatchObject({ maxImageSize: LIMITS.sourcePixels, wasmUrl: '/pdfjs/wasm/' });
  return close().then(() => expect(console.warn).toBe(before));
});
