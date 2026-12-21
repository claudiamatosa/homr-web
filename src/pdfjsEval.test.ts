import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';

const require = createRequire(import.meta.url);
const root = dirname(require.resolve('pdfjs-dist/package.json'));

test('PDF.js never builds code from text, so a PDF can never run code', () => {
  // The worker may use eval for OpenCV.js and onnxruntime-web; PDF.js, which reads untrusted files, must not.
  // The build folder is what a browser loads, and the legacy one what Node loads.
  for (const file of ['build/pdf.mjs', 'build/pdf.worker.mjs', 'legacy/build/pdf.mjs', 'legacy/build/pdf.worker.mjs']) {
    // The legacy build carries the core-js polyfills, which look for the global object with this fixed text as a last
    // resort. It is the same in every build and holds nothing from a file, so it alone is let through.
    const code = readFileSync(join(root, file), 'utf8').replaceAll("Function('return this')()", '');
    expect(code.match(/new Function\s*\(|[^\w.$]eval\s*\(|[^\w.$]Function\s*\(/g), file).toBeNull();
  }
});
