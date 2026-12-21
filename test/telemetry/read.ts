/** The child process of the test of telemetry: reads the two-page score with the built package, and prints the result. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { modelBytes } from '../models.ts';

const root = resolve(import.meta.dirname, '..', '..');
const entry = await import(pathToFileURL(resolve(root, 'dist', 'node', 'index.js')).href);
const reader = await entry.createReader({ loadModel: async ({ name }: { name: never }) => modelBytes(name) });
try {
  const score = new Blob([readFileSync(resolve(root, 'corpus', 'pieces', 'two-pages', 'score.pdf'))]);
  const { musicXml, pages } = await reader.read(score);
  console.log(JSON.stringify({ musicXml: musicXml.length, pages: pages.length }));
} finally {
  reader.close();
}
