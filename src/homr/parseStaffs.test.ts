import { beforeAll, describe, expect, test } from 'vitest';
import { differencesFrom } from '../../test/compare.ts';
import { imageOf } from '../../test/images.ts';
import { haveModels, modelBytes } from '../../test/models.ts';
import { loadRecording, recordedPages } from '../../test/recordings.ts';
import { recordedFiltered } from '../../test/stages.ts';
import { loadCv } from './cv.ts';
import { fromRecord, type MultiStaff, type Staff, toRecord } from './model.ts';
import type { NdArray } from './ndarray.ts';
import { NumberReader, readNumbers } from './numberRecognition.ts';
import { createSession } from './onnx.ts';
import { assembleVoices, parseStaffs, readingOrder } from './staffParsing.ts';
import { layoutOf } from './systemRepair.ts';
import { Staff2Score } from './transformer/staff2score.ts';
import type { EncodedSymbol } from './transformer/vocabulary.ts';

beforeAll(loadCv);
const pages = recordedPages();
const list = <T>(value: T | T[], many: boolean): T[] => (many ? (value as T[]) : [value as T]);
/** Tokens only: coordinates come from attention, compared in the transformer's test. */
const tokens = (symbols: unknown) =>
  (toRecord(symbols) as Record<string, unknown>[]).map(
    ({ coordinates: _, image_coordinates: __, _duration: ___, ...rest }) => rest,
  );
const recordedTokens = (symbols: unknown) =>
  (symbols as Record<string, unknown>[]).map(
    ({ coordinates: _, image_coordinates: __, _duration: ___, ...rest }) => rest,
  );

describe.skipIf(pages.length === 0 || !haveModels())("matches homr's staffs after parsing", () => {
  let numbers: NumberReader;
  let staff2score: Staff2Score;
  beforeAll(async () => {
    numbers = new NumberReader(await createSession(modelBytes('numbers'), ['wasm']));
    staff2score = new Staff2Score(
      await createSession(modelBytes('encoder'), ['wasm']),
      await createSession(modelBytes('decoder'), ['wasm']),
    );
  });

  for (const { piece, variant, page } of pages) {
    test(`${piece}/${variant}/${page}`, async () => {
      const recorded = loadRecording(piece, variant, page, 'staffImages') as Record<string, unknown>;
      const { multiStaffs } = loadRecording(piece, variant, page, 'repaired') as { multiStaffs: unknown };
      const { staffs: systems, parts, order } = readingOrder(fromRecord(multiStaffs) as MultiStaff[]);
      const many = order.length > 1;
      const images = list(recorded.image as NdArray, many);
      const staffs = list(recorded.staff as unknown, many);
      const read = list(recorded.tokens as unknown[], many) as unknown[][];
      const withNumbers = list(recorded.withNumbers as unknown[], many) as unknown[][];

      // Numbers, from homr's tokens and staff images.
      const results = new Map<string, EncodedSymbol[]>();
      for (const [k, { staffIndex, voice }] of order.entries()) {
        const ours = await readNumbers(
          imageOf(images[k]),
          fromRecord(read[k]) as EncodedSymbol[],
          fromRecord(staffs[k]) as Staff,
          numbers,
        );
        expect(differencesFrom(tokens(ours), recordedTokens(withNumbers[k]), `numbers ${k}`)).toEqual([]);
        if (withNumbers[k].length) results.set(`${staffIndex},${voice}`, fromRecord(withNumbers[k]) as EncodedSymbol[]);
      }

      // Voices, from homr's readings.
      const parsed = recorded.parsed as unknown[];
      const voices = Math.max(...systems.map((s) => s.staffs.length));
      const layout = layoutOf(systems.find((row) => row.staffs.length === voices)!);
      expect(
        differencesFrom(
          assembleVoices(results, parts, layout, voices).map(tokens),
          (parsed as unknown[][]).map(recordedTokens),
          'voices',
        ),
      ).toEqual([]);

      // The whole step, with the port's own staff images.
      const whole = await parseStaffs(
        fromRecord(multiStaffs) as MultiStaff[],
        recordedFiltered(piece, variant, page).preprocessed,
        { staff2score, numbers },
      );
      expect(differencesFrom(whole.map(tokens), (parsed as unknown[][]).map(recordedTokens), 'parseStaffs')).toEqual(
        [],
      );
    });
  }
});
