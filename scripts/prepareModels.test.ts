import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { expect, test } from 'vitest';
import { type Manifest, prepareModels } from './prepareModels.ts';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const zip = (files: Record<string, Uint8Array>) => zipSync(files);
const folder = () => mkdtempSync(join(tmpdir(), 'models-'));

const release = 'https://example.org/release/';
function manifestFor(zips: Record<string, Uint8Array>, onnx = 'model.onnx'): Manifest {
  return {
    homrCommit: 'abc',
    release,
    huggingFace: { repository: 'someone/models', commit: null },
    models: Object.entries(zips).map(([name, bytes]) => ({
      name,
      release: `${name}.zip`,
      releaseSha256: sha256(bytes),
      onnx: `${name}-${onnx}`,
      bytes: null,
      sha256: null,
    })) as Manifest['models'],
  };
}
const serve = (zips: Record<string, Uint8Array>) => async (url: string) => zips[url.slice(release.length, -4)];

test('writes the model inside each release file, with its size and fingerprint', async () => {
  const model = new Uint8Array([1, 2, 3]);
  const zips = { segmentation: zip({ 'segmentation-model.onnx': model }) };
  const outDir = folder();
  const prepared = await prepareModels(manifestFor(zips), { fetchFile: serve(zips), outDir });
  expect(readFileSync(join(outDir, 'segmentation-model.onnx'))).toEqual(Buffer.from(model));
  expect(prepared).toEqual([
    { name: 'segmentation', onnx: 'segmentation-model.onnx', bytes: 3, sha256: sha256(model) },
  ]);
});

test('stops before writing anything when a release file has changed', async () => {
  const zips = {
    segmentation: zip({ 'segmentation-model.onnx': new Uint8Array([1]) }),
    encoder: zip({ 'encoder-model.onnx': new Uint8Array([2]) }),
  };
  const manifest = manifestFor(zips);
  manifest.models[1].releaseSha256 = '0'.repeat(64);
  const outDir = folder();
  await expect(prepareModels(manifest, { fetchFile: serve(zips), outDir })).rejects.toThrow('encoder.zip');
  expect(readdirSync(outDir)).toEqual([]);
});

test('writes only the expected model', async () => {
  const zips = {
    segmentation: zip({
      'segmentation-model.onnx': new Uint8Array([1]),
      '../evil.onnx': new Uint8Array([2]),
      'notes/readme.txt': new Uint8Array([3]),
    }),
  };
  const outDir = folder();
  await prepareModels(manifestFor(zips), { fetchFile: serve(zips), outDir });
  expect(readdirSync(outDir)).toEqual(['segmentation-model.onnx']);
  expect(readdirSync(join(outDir, '..')).includes('evil.onnx')).toBe(false);
});

test('refuses a release file without the expected model', async () => {
  const zips = { segmentation: zip({ 'other.onnx': new Uint8Array([1]) }) };
  await expect(prepareModels(manifestFor(zips), { fetchFile: serve(zips), outDir: folder() })).rejects.toThrow(
    'segmentation-model.onnx',
  );
});

test("fetches from homr's release", async () => {
  const zips = { segmentation: zip({ 'segmentation-model.onnx': new Uint8Array([1]) }) };
  const asked: string[] = [];
  const fetchFile = async (url: string) => {
    asked.push(url);
    return serve(zips)(url);
  };
  await prepareModels(manifestFor(zips), { fetchFile, outDir: folder() });
  expect(asked).toEqual(['https://example.org/release/segmentation.zip']);
});
