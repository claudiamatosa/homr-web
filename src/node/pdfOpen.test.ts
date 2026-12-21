import { expect, test, vi } from 'vitest';
import { countPages } from './pages.ts';

// A build of PDF.js whose getDocument throws at once, before any document exists.
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  getDocument: () => {
    throw new Error('getDocument failed at once');
  },
  VerbosityLevel: { ERRORS: 0, WARNINGS: 1 },
}));

const pdf = () => new Blob(['%PDF-1.7\n']);

test('takes the watch of the document off console.warn when getDocument throws at once', async () => {
  await expect(countPages([pdf()])).rejects.toThrow('getDocument failed at once');
  // The quiet watch of the thread, started with PDF.js, stays; the watch of the document is gone, so console.warn is
  // the same after each failure.
  const after = console.warn;
  await expect(countPages([pdf()])).rejects.toThrow('getDocument failed at once');
  expect(console.warn).toBe(after);
});
