/** Builds dist/: the library compiled by tsc, OpenCV.js as an ES module, and the PDF.js assets it hands to PDF.js. */
import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
rmSync(join(ROOT, 'dist'), { recursive: true, force: true });
execFileSync(join(ROOT, 'node_modules', '.bin', 'tsc'), ['-p', join(ROOT, 'tsconfig.build.json')], {
  stdio: 'inherit',
});
// tsc wraps the worker's import of OpenCV.js in a helper, which hides webpack's hint inside it; the hint goes back in
// front, where webpack reads it, so webpack leaves the import to the browser.
const worker = join(ROOT, 'dist', 'worker.js');
const wrapped = 'import(__rewriteRelativeImportExtension(/* webpackIgnore: true */ /* @vite-ignore */ url))';
const source = readFileSync(worker, 'utf8');
if (!source.includes(wrapped))
  throw new Error('dist/worker.js: the import of OpenCV.js is not as scripts/build.ts expects');
writeFileSync(
  worker,
  source.replace(wrapped, 'import(/* webpackIgnore: true */ /* @vite-ignore */ __rewriteRelativeImportExtension(url))'),
);
for (const folder of ['wasm', 'cmaps', 'standard_fonts', 'iccs'])
  cpSync(join(ROOT, 'node_modules', 'pdfjs-dist', folder), join(ROOT, 'dist', 'pdfjs', folder), { recursive: true });

// OpenCV.js is a UMD script whose CommonJS export is a promise of the module. Wrapped as an ES module, it gives load(),
// which waits for the module and returns it inside an object, as a module with then() can't be a promise's value.
const opencv = readFileSync(join(ROOT, 'node_modules', '@techstark', 'opencv-js', 'dist', 'opencv.js'), 'utf8');
writeFileSync(
  join(ROOT, 'dist', 'opencv.js'),
  `// OpenCV.js 5.0.0 (Apache-2.0), from @techstark/opencv-js, wrapped as an ES module by homr-web.
const module = { exports: {} };
const exports = module.exports;
${opencv}
const ready = module.exports;
export const load = () => new Promise((done, fail) => ready.then((cv) => done({ cv }), fail));
`,
);
