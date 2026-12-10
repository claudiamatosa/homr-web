/**
 * Downloads homr's models from its GitHub release, checks each file against its recorded fingerprint and unzips the
 * one model inside. Used by the workflow that uploads the models to Hugging Face.
 *
 * Usage: node scripts/prepareModels.ts <outDir>
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { unzipSync } from 'fflate';

export interface ModelEntry {
  name: 'segmentation' | 'encoder' | 'decoder' | 'staffRelations' | 'staffPieces' | 'numbers';
  /** The file in homr's release. */
  release: string;
  releaseSha256: string;
  /** The model inside the release file. */
  onnx: string;
  bytes: number | null;
  sha256: string | null;
}

export interface Manifest {
  homrCommit: string;
  release: string;
  huggingFace: { repository: string; commit: string | null };
  models: ModelEntry[];
}

export interface Prepared {
  name: string;
  onnx: string;
  bytes: number;
  sha256: string;
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function prepareModels(
  manifest: Manifest,
  { fetchFile, outDir }: { fetchFile: (url: string) => Promise<Uint8Array>; outDir: string },
): Promise<Prepared[]> {
  // Everything is checked before anything is written, so a changed file leaves nothing half done.
  const models = [];
  for (const entry of manifest.models) {
    const zip = await fetchFile(manifest.release + entry.release);
    if (sha256(zip) !== entry.releaseSha256) throw new Error(`${entry.release} is not the file that was recorded`);
    // Only the expected model is unzipped: no other names, so no paths outside the folder.
    const files = unzipSync(zip, { filter: (file) => file.name === entry.onnx });
    const model = files[entry.onnx];
    if (!model) throw new Error(`${entry.release} has no ${entry.onnx}`);
    models.push({ entry, model });
  }
  mkdirSync(outDir, { recursive: true });
  return models.map(({ entry, model }) => {
    writeFileSync(join(outDir, entry.onnx), model);
    return { name: entry.name, onnx: entry.onnx, bytes: model.length, sha256: sha256(model) };
  });
}

async function fetchFile(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: status ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

if (import.meta.main) {
  const outDir = resolve(process.argv[2] ?? 'models');
  const manifest: Manifest = JSON.parse(readFileSync(new URL('../models.json', import.meta.url), 'utf8'));
  const prepared = await prepareModels(manifest, { fetchFile, outDir });
  writeFileSync(join(outDir, 'prepared.json'), `${JSON.stringify(prepared, null, 2)}\n`);
  for (const { onnx, bytes } of prepared) console.log(`${onnx}  ${bytes} bytes`);
}
