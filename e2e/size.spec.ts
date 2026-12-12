import { downloadSize } from '../scripts/downloadSize.ts';
import { expect, test } from './test.ts';

// Needs no browser: it measures the bundle npm run e2e has just built. Run once, in Chrome's project.
test('fits in 200 MB, with one onnxruntime WebAssembly file for WebGPU and one without', ({ browserName }) => {
  test.skip(browserName !== 'chromium', 'Measured once');
  const { total, wasm, code, models } = downloadSize();
  console.log(`code ${(code / 1e6).toFixed(1)} MB gzipped, models ${(models / 1e6).toFixed(1)} MB`);
  expect(wasm).toHaveLength(2);
  expect(total).toBeLessThan(200e6);
});
