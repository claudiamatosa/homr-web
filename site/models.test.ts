import type { Model } from '@claudiamatosa/homr-web';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { forgetModels, loadModel } from './models.ts';

const model: Model = { name: 'numbers', url: 'https://models.test/numbers.onnx', bytes: 4, sha256: '' };
let kept: Map<string, Response>;

beforeEach(() => {
  kept = new Map();
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (url: string) => kept.get(url)?.clone(),
      put: async (url: string, response: Response) => void kept.set(url, response),
    }),
    delete: async () => {
      kept.clear();
      return true;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const answer = (bytes: number[], status = 200) => {
  const fetched = vi.fn(async () => new Response(new Uint8Array(bytes), { status }));
  vi.stubGlobal('fetch', fetched);
  return fetched;
};

test('downloads a model once, reporting its bytes, then takes it from the cache', async () => {
  const fetched = answer([1, 2, 3, 4]);
  const onBytes = vi.fn();
  expect([...(await loadModel(model, { onBytes }))]).toEqual([1, 2, 3, 4]);
  expect([...(await loadModel(model, { onBytes }))]).toEqual([1, 2, 3, 4]);
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(onBytes.mock.calls.flat()).toEqual([4, 4]);
});

test.each([
  ['a failed download', [1, 2, 3, 4], 503, '503'],
  ['an incomplete model', [1, 2], 200, 'incomplete'],
  ['a model that is too large', [1, 2, 3, 4, 5], 200, 'too large'],
])('refuses %s and keeps nothing', async (_, bytes, status, message) => {
  answer(bytes, status);
  await expect(loadModel(model)).rejects.toThrow(message);
  expect(kept.size).toBe(0);
});

test('still works where the cache is blocked', async () => {
  vi.stubGlobal('caches', { open: () => Promise.reject(new Error('blocked')) });
  answer([1, 2, 3, 4]);
  expect(await loadModel(model)).toHaveLength(4);
});

test('downloads nothing once stopped', async () => {
  const fetched = answer([1, 2, 3, 4]);
  await expect(loadModel(model, { signal: AbortSignal.abort() })).rejects.toThrow();
  expect(fetched).not.toHaveBeenCalled();
});

test('downloads again after the models are forgotten', async () => {
  const fetched = answer([1, 2, 3, 4]);
  await loadModel(model);
  await forgetModels();
  await loadModel(model);
  expect(fetched).toHaveBeenCalledTimes(2);
});
