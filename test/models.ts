/** The models for tests, from the prepared upload in .tmp/models-out (scripts/prepareModels.ts). */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import manifest from '../models.json' with { type: 'json' };

export const MODELS_FOLDER = resolve(import.meta.dirname, '..', '.tmp', 'models-out');
export type ModelName = (typeof manifest.models)[number]['name'];

export const haveModels = () => existsSync(MODELS_FOLDER);

export function modelBytes(name: ModelName): Uint8Array {
  const entry = manifest.models.find((m) => m.name === name)!;
  return new Uint8Array(readFileSync(join(MODELS_FOLDER, entry.onnx)));
}
