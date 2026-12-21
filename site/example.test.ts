import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { haveModels, MODELS_FOLDER } from '../test/models.ts';

const root = resolve(import.meta.dirname, '..');
const ready = haveModels() && existsSync(join(root, 'dist', 'node', 'index.js'));

/** The folder that the example reads the models from: each model as <sha256>.onnx, made of links to the prepared models. */
function modelsByHash() {
  const folder = join(root, '.tmp', 'models-by-hash');
  mkdirSync(folder, { recursive: true });
  const { models } = JSON.parse(readFileSync(join(root, 'models.json'), 'utf8'));
  for (const { onnx, sha256 } of models) {
    const link = join(folder, `${sha256}.onnx`);
    if (!existsSync(link)) symlinkSync(join(MODELS_FOLDER, onnx), link);
  }
  return folder;
}

// The source that the site shows is run here, not only typechecked, with the built package and the real models.
test.skipIf(!ready)('the example for Node reads a two-page score from a file', { timeout: 900_000 }, async () => {
  const { toMusicXml } = await import('./examples/node.ts');
  const musicXml = await toMusicXml(join(root, 'corpus', 'pieces', 'two-pages', 'score.pdf'), modelsByHash());
  expect(musicXml).toContain('<score-partwise');
  expect(musicXml).toContain('<measure');
});
