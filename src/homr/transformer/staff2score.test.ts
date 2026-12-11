import { appendFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { differencesFrom } from '../../../test/compare.ts';
import { imageOf } from '../../../test/images.ts';
import { haveModels, modelBytes } from '../../../test/models.ts';
import { loadRecording, recordedPages } from '../../../test/recordings.ts';
import { fromRecord, type Staff, toRecord } from '../model.ts';
import type { NdArray } from '../ndarray.ts';
import { createSession } from '../onnx.ts';
import { predictBest } from '../staffParsingTromr.ts';
import { Staff2Score } from './staff2score.ts';
import vocabulary from './vocabulary.json' with { type: 'json' };

const pages = recordedPages();
const list = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);

test("has homr's vocabularies", () => {
  // Exported from homr by reference/export_vocabulary.py.
  expect(Object.keys(vocabulary.rhythm)).toHaveLength(285);
  expect(vocabulary.rhythm.EOS).toBe(2);
  expect(Object.keys(vocabulary.position)).toEqual(['.', 'upper', 'upper2', 'lower', 'lower2']);
});

describe.skipIf(pages.length === 0 || !haveModels())('reads every recorded staff as homr does', () => {
  let model: Staff2Score;
  beforeAll(async () => {
    model = new Staff2Score(
      await createSession(modelBytes('encoder'), ['wasm']),
      await createSession(modelBytes('decoder'), ['wasm']),
    );
  });
  for (const { piece, variant, page } of pages) {
    test(`${piece}/${variant}/${page}`, async () => {
      const recorded = loadRecording(piece, variant, page, 'staffImages') as Record<string, unknown>;
      const inputs = list(recorded.encoderInput as NdArray | NdArray[]);
      const decoded = list(recorded.decoded as unknown) as unknown[][];
      const tokens = (inputs.length === 1 ? [recorded.tokens] : recorded.tokens) as unknown[][];
      const staffs = list(recorded.staff as unknown);
      const started = Date.now();
      let largest = 0;
      let far = 0;
      let values = 0;
      for (const [k, input] of inputs.entries()) {
        const ours = await model.predict(imageOf(input));
        const text = (symbols: unknown[]) => symbols.map((s) => (s as { rhythm: string }).rhythm);
        expect(text(toRecord(ours) as unknown[]), `staff ${k}`).toEqual(text(decoded[k]));
        // Tokens exactly. The attention coordinates are imprecise by design, and WebAssembly sums the fp32 attention
        // in another order: they are compared loosely below.
        const withoutCoordinates = (symbols: unknown) =>
          (symbols as Record<string, unknown>[]).map(({ coordinates: _, ...rest }) => rest);
        expect(
          differencesFrom(withoutCoordinates(toRecord(ours)), withoutCoordinates(decoded[k]), `staff ${k}`),
        ).toEqual([]);
        for (const [i, symbol] of ours.entries()) {
          const theirs = ((decoded[k][i] as { coordinates: NdArray }).coordinates.data as Float32Array) ?? [];
          const mine = (symbol.coordinates as NdArray).data as Float32Array;
          expect(mine.length).toBe(theirs.length);
          for (const [j, v] of mine.entries()) {
            const difference = Math.abs(v - theirs[j]);
            largest = Math.max(largest, difference);
            if (difference > 3) far++;
            values++;
          }
        }
        const best = predictBest(ours, fromRecord(staffs[k]) as Staff);
        expect(differencesFrom(withoutCoordinates(toRecord(best)), withoutCoordinates(tokens[k]), `best ${k}`)).toEqual(
          [],
        );
      }
      appendFileSync(
        '.tmp/decode.txt',
        `${piece}/${variant}/${page}: ${inputs.length} staffs in ${((Date.now() - started) / 1000).toFixed(1)} s, coordinates within ${largest.toFixed(2)} px\n`,
      );
      // Where two image patches draw almost the same attention, a symbol's point can move further.
      expect(largest).toBeLessThanOrEqual(20);
      expect(far / values).toBeLessThanOrEqual(0.01);
    });
  }
});
