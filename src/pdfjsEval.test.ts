import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';

const require = createRequire(import.meta.url);
const build = join(dirname(require.resolve('pdfjs-dist/package.json')), 'build');

test('PDF.js never builds code from text, so a PDF can never run code', () => {
  // The worker may use eval for OpenCV.js and onnxruntime-web; PDF.js, which reads untrusted files, must not.
  for (const file of ['pdf.mjs', 'pdf.worker.mjs']) {
    const code = readFileSync(join(build, file), 'utf8');
    expect(code.match(/new Function\s*\(|[^\w.$]eval\s*\(|[^\w.$]Function\s*\(/g), file).toBeNull();
  }
});
