import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { modelCard } from './modelCard.ts';
import type { Manifest, Prepared } from './prepareModels.ts';

const manifest: Manifest = JSON.parse(readFileSync('models.json', 'utf8'));
const prepared: Prepared[] = manifest.models.map((model, i) => ({
  name: model.name,
  onnx: model.onnx,
  bytes: 1000 + i,
  sha256: String(i).repeat(64),
}));
const card = modelCard(manifest, prepared);

test('names the licence for Hugging Face', () => {
  expect(card.startsWith('---\n')).toBe(true);
  expect(card.split('---')[1]).toContain('license: cc-by-sa-4.0');
});

test('credits homr', () => {
  expect(card).toContain('homr contributors');
  expect(card).toContain('https://github.com/liebharc/homr');
  expect(card).toContain(manifest.homrCommit);
});

test('says the files are unchanged, with their fingerprints', () => {
  expect(card).toContain('unchanged');
  for (const { onnx, bytes, sha256 } of prepared) {
    expect(card).toContain(onnx);
    expect(card).toContain(String(bytes));
    expect(card).toContain(sha256);
  }
});
