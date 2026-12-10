/**
 * The README of the Hugging Face repository: where the models come from, their licence, and their fingerprints.
 *
 * Usage: node scripts/modelCard.ts <outDir>, after prepareModels has written <outDir>/prepared.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Manifest, Prepared } from './prepareModels.ts';

const DESCRIPTIONS: Record<string, string> = {
  segmentation: 'Finds staff lines, notes and other symbols on a page (fp16).',
  encoder: 'Reads the image of one staff (transformer encoder).',
  decoder: 'Writes the music of that staff, one token at a time (transformer decoder).',
  staffRelations: 'Decides which staves belong together.',
  staffPieces: 'Joins pieces of one staff that were found apart.',
  numbers: 'Reads numbers on the page, such as the 3 of a triplet.',
};

export function modelCard(manifest: Manifest, prepared: Prepared[]): string {
  const homr = 'https://github.com/liebharc/homr';
  const rows = prepared.map(
    ({ name, onnx, bytes, sha256 }) => `| \`${onnx}\` | ${DESCRIPTIONS[name] ?? ''} | ${bytes} | \`${sha256}\` |`,
  );
  return `---
license: cc-by-sa-4.0
library_name: onnx
tags:
  - optical-music-recognition
  - sheet-music
---

# homr models for homr-web

The models of [homr](${homr}), an optical music recognition program, for [homr-web](https://github.com/claudiamatosa/homr-web), which runs homr in a web browser.

The files are unchanged copies of the models in homr's release [\`onnx_checkpoints\`](${homr}/releases/tag/onnx_checkpoints), as used by homr at commit [\`${manifest.homrCommit}\`](${homr}/commit/${manifest.homrCommit}). A GitHub Actions workflow in homr-web downloads them, checks each release file against its recorded SHA-256, and uploads them here.

## Credits and licence

homr model weights by the homr contributors, ${homr}, licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## Files

| File | What it does | Bytes | SHA-256 |
|---|---|---|---|
${rows.join('\n')}
`;
}

if (import.meta.main) {
  const outDir = resolve(process.argv[2] ?? 'models');
  const manifest: Manifest = JSON.parse(readFileSync(new URL('../models.json', import.meta.url), 'utf8'));
  const prepared: Prepared[] = JSON.parse(readFileSync(join(outDir, 'prepared.json'), 'utf8'));
  writeFileSync(join(outDir, 'README.md'), modelCard(manifest, prepared));
}
