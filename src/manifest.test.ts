import { expect, test } from 'vitest';
import manifest from '../models.json' with { type: 'json' };
import { MODELS } from './manifest.ts';

test('lists the models of models.json, at its Hugging Face commit', () => {
  const { repository, commit } = manifest.huggingFace;
  expect(MODELS).toEqual(
    manifest.models.map((m) => ({
      name: m.name,
      url: `https://huggingface.co/${repository}/resolve/${commit}/${m.onnx}`,
      bytes: m.bytes,
      sha256: m.sha256,
    })),
  );
});
