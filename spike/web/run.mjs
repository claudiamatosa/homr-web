// Opens Chrome, serves the page, models and recordings from disk without a server, and runs every model.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

// A project with onnxruntime-web installed, and the Python environment that has homr's models.
const APP = process.env.APP ?? '../../../violin-sheet-music-generator';
const require = createRequire(`${APP}/package.json`);
const { chromium } = require('playwright');

const HERE = path.dirname(new URL(import.meta.url).pathname);
const SPIKE = path.dirname(HERE);
const ORT = path.join(APP, 'node_modules/onnxruntime-web/dist');
const stats = JSON.parse(await readFile(path.join(SPIKE, 'recorded/stats.json'), 'utf8'));

const TYPES = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', html: 'text/html' };
const browser = await chromium.launch({
  channel: process.env.CHANNEL || undefined,
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-angle=metal'],
});
const page = await browser.newPage({ ignoreHTTPSErrors: true });
page.on('console', (m) => console.error('page:', m.text().slice(0, 300)));
await page.goto('http://localhost:4391/');
await page.waitForFunction(() => window.runModel);
console.log('GPU:', await page.evaluate(() => window.gpu()));
console.log('isolated:', await page.evaluate(() => crossOriginIsolated));

const providers = (process.env.PROVIDERS || 'webgpu,wasm').split(',');
for (const [model, s] of Object.entries(stats)) {
  if (model === 'total' || (process.env.MODELS && !process.env.MODELS.split(',').some((m) => model.startsWith(m)))) continue;
  for (const provider of providers) {
    const r = await page.evaluate(([m, p, c, pr]) => window.runModel(m, p, c, pr), [model, s.path, [1, 2].filter((n) => n <= s.calls), provider]);
    r.nativeMsPerCall = +((s.seconds / s.calls) * 1000).toFixed(1);
    r.nativeCalls = s.calls;
    console.log(JSON.stringify(r));
  }
}
await browser.close();
