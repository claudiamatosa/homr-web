import { expect, test } from 'vitest';
import type { Session, Tensor } from '../onnx.ts';
import { EOS_TOKEN } from './configs.ts';
import { ScoreDecoder } from './decoderInference.ts';
import vocabulary from './vocabulary.json' with { type: 'json' };

const CACHES = 32;

/** Answers two symbols, then the end, and keeps every cache it was given and gave. */
function fakeDecoder() {
  const given: Float32Array[] = [];
  const sizes: number[][] = [];
  const best = (size: number, at: number): Tensor => {
    const data = new Float32Array(size);
    data[at] = 1;
    return { data, dims: [1, 1, size], type: 'float32' };
  };
  const note = Object.entries(vocabulary.rhythm).find(([name]) => name.startsWith('note'))![1];
  const session: Session = {
    inputNames: [],
    outputNames: [],
    async run(feeds) {
      const step = sizes.length;
      sizes.push(Array.from({ length: CACHES }, (_, i) => (feeds[`cache_in${i}`].data as Float32Array).length));
      const outputs: Record<string, Tensor> = {
        out_rhythms: best(285, step === 2 ? EOS_TOKEN : note),
        out_pitchs: best(72, 5),
        out_lifts: best(7, 3),
        out_positions: best(5, 1),
        out_articulations: best(96, 5),
        out_slurs: best(17, 5),
        attention: { data: new Float32Array([1, 2]), dims: [2], type: 'float32' },
      };
      for (let i = 0; i < CACHES; i++) {
        const data = new Float32Array(64 * (step + 1));
        given.push(data);
        outputs[`cache_out${i}`] = { data, dims: [1, 8, step + 1, 8], type: 'float32' };
      }
      return outputs;
    },
    release: async () => {},
  };
  return { session, given, sizes };
}

test('frees every cache once the next step has used it', async () => {
  const { session, given, sizes } = fakeDecoder();
  const context: Tensor = { data: new Float32Array(1024), dims: [1, 2, 512], type: 'float32' };
  const symbols = await new ScoreDecoder(session).generate(1, 0, context);
  expect(symbols).toHaveLength(2);
  // Each step still had the whole cache of the one before.
  expect(sizes.map((s) => s[0])).toEqual([0, 64, 128]);
  expect(given).toHaveLength(3 * CACHES);
  expect(given.every((data) => data.buffer.byteLength === 0)).toBe(true);
});

test('frees the caches when a step fails', async () => {
  const { session, given, sizes } = fakeDecoder();
  const run = session.run;
  session.run = (feeds) => (sizes.length === 1 ? Promise.reject(new Error('lost')) : run(feeds));
  const context: Tensor = { data: new Float32Array(1024), dims: [1, 2, 512], type: 'float32' };
  await expect(new ScoreDecoder(session).generate(1, 0, context)).rejects.toThrow('lost');
  expect(given.every((data) => data.buffer.byteLength === 0)).toBe(true);
});
