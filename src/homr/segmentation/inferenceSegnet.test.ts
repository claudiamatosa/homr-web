import { beforeAll, describe, expect, test } from 'vitest';
import { expectSameAsRecorded } from '../../../test/compare.ts';
import { arrayOf, imageOf } from '../../../test/images.ts';
import { haveModels, modelBytes } from '../../../test/models.ts';
import { loadRecording, recordedPages } from '../../../test/recordings.ts';
import { liveCount, loadCv } from '../cv.ts';
import type { NdArray } from '../ndarray.ts';
import { createSession, type Session, type Tensor } from '../onnx.ts';
import { extract } from './inferenceSegnet.ts';

beforeAll(loadCv);

/** Answers every tile with class 4 (staff) where the input is dark, and records where tiles were taken. */
function fakeSession(seen: number[][]): Session {
  return {
    inputNames: ['input'],
    outputNames: ['output'],
    async run({ input }) {
      const [batch, , size] = input.dims;
      const out = new Float32Array(batch * 6 * size * size);
      for (let b = 0; b < batch; b++) out[(b * 6 + 4) * size * size] = 1;
      seen.push([batch]);
      return { output: { data: out, dims: [batch, 6, size, size], type: 'float32' } satisfies Tensor };
    },
    release: async () => {},
  };
}

test('cuts the page into tiles of 320 as homr does, in batches of 8', async () => {
  const seen: number[][] = [];
  const image = { width: 1000, height: 700, channels: 1 as const, data: new Uint8Array(1000 * 700).fill(200) };
  const result = await extract(image, fakeSession(seen), { stepSize: 320 });
  // Rows at 0, 320 and 380 (700 - 320); columns at 0, 320, 640 and 680: 12 tiles, a batch of 8 and one of 4.
  expect(seen).toEqual([[8], [4]]);
  expect([result.staff.width, result.staff.height]).toEqual([1000, 700]);
  // Each tile marks its top left pixel as staff.
  expect(result.staff.data[0]).toBe(1);
  expect(result.staff.data[320]).toBe(1);
  expect(result.staff.data[1]).toBe(0);
});

const pages = recordedPages();
describe.skipIf(pages.length === 0 || !haveModels())("matches homr's masks on every recorded page", () => {
  let session: Session;
  beforeAll(async () => {
    session = await createSession(modelBytes('segmentation'), ['wasm']);
  });
  for (const { piece, variant, page } of pages) {
    test(`${piece}/${variant}/${page}`, async () => {
      const { clahe } = loadRecording(piece, variant, page, 'prepare') as { clahe: NdArray };
      const { result } = loadRecording(piece, variant, page, 'segmentation') as {
        result: Record<string, NdArray>;
      };
      const masks = await extract(imageOf(clahe), session, { stepSize: 320 });
      for (const name of ['staff', 'symbols', 'stemsRests', 'notehead', 'clefsKeys'] as const) {
        const recorded = result[name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)];
        expectSameAsRecorded(arrayOf(masks[name]), recorded, name, 0);
      }
      expect(liveCount()).toBe(0);
    });
  }
});
