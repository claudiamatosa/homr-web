import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

/** A message when dist/node/worker.js is missing or older than a source file that it is built from, else nothing. */
export function staleBuild(): string | undefined {
  const built = join(root, 'dist', 'node', 'worker.js');
  if (!existsSync(built)) return 'dist/node/worker.js is missing: run `npm run build` first.';
  const sources = [
    ...readdirSync(join(root, 'src', 'node'))
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .map((name) => join(root, 'src', 'node', name)),
    join(root, 'src', 'reading.ts'),
    join(root, 'src', 'pages.ts'),
    join(root, 'src', 'pdfWarnings.ts'),
  ];
  const newer = sources.find((file) => statSync(file).mtimeMs > statSync(built).mtimeMs);
  return newer
    ? `${newer.slice(root.length + 1)} is newer than dist/node/worker.js: run \`npm run build\` first.`
    : undefined;
}
