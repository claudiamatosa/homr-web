import { existsSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { differencesFrom, expectSameAsRecorded } from '../../test/compare.ts';
import { haveModels, modelBytes } from '../../test/models.ts';
import { loadRecording, RECORDINGS, recordedPages } from '../../test/recordings.ts';
import { recordedFiltered } from '../../test/stages.ts';
import { liveCount, loadCv } from './cv.ts';
import { fromRecord, type MultiStaff, type Staff, toRecord } from './model.ts';
import type { NdArray } from './ndarray.ts';
import { createSession } from './onnx.ts';
import { groupStaffs, horizontalPairs, joinPiecesWithModel, pageInputs, StaffRelationModel } from './staffRelations.ts';
import { repairSystems } from './systemRepair.ts';

beforeAll(loadCv);
const pages = recordedPages();

describe.skipIf(pages.length === 0 || !haveModels())("matches homr's groups and repaired systems", () => {
  let vertical: StaffRelationModel;
  let horizontal: StaffRelationModel;
  beforeAll(async () => {
    vertical = new StaffRelationModel(await createSession(modelBytes('staffRelations'), ['wasm']));
    horizontal = new StaffRelationModel(await createSession(modelBytes('staffPieces'), ['wasm']));
  });

  for (const { piece, variant, page } of pages) {
    test(`${piece}/${variant}/${page}`, async () => {
      const predictions = recordedFiltered(piece, variant, page);
      const { staffs } = loadRecording(piece, variant, page, 'staffs') as { staffs: unknown };
      const groups = loadRecording(piece, variant, page, 'groups') as Record<string, unknown>;

      const joined = await joinPiecesWithModel(predictions, fromRecord(staffs) as Staff[], horizontal);
      expectSameAsRecorded(toRecord(joined), groups.joined, 'joined', 1e-5);

      const recordedJoined = fromRecord(groups.joined) as Staff[];
      const [pairs, crops] = pageInputs(predictions, recordedJoined);
      expect(pairs).toEqual(groups.pairs);
      // OpenCV's remap turns map coordinates into fixed point; a coordinate right at a step can round either way, so
      // a few crop values in 10,000 may differ. What matters is that the groups come out the same.
      const expectedCrops = (groups.crops as NdArray).data as Float32Array;
      const ourCrops = crops.data as Float32Array;
      const off = ourCrops.filter((v, i) => Math.abs(v - expectedCrops[i]) > 1e-4).length;
      expect(off / Math.max(1, ourCrops.length)).toBeLessThanOrEqual(1e-4);
      const fromOurCrops = groupStaffs(recordedJoined, pairs, await vertical.predict(crops));
      expectSameAsRecorded(toRecord(fromOurCrops), groups.multiStaffs, 'multiStaffs from our crops', 1e-5);

      const recordedProbabilities = groups.probabilities as NdArray;
      const probabilities = await vertical.predict(groups.crops as NdArray);
      expectSameAsRecorded(probabilities, recordedProbabilities, 'probabilities', 1e-4);

      const grouped = groupStaffs(recordedJoined, groups.pairs as [number, number][], recordedProbabilities);
      expectSameAsRecorded(toRecord(grouped), groups.multiStaffs, 'multiStaffs', 1e-5);

      const { multiStaffs } = loadRecording(piece, variant, page, 'repaired') as { multiStaffs: unknown };
      const repaired = repairSystems(fromRecord(groups.multiStaffs) as MultiStaff[]);
      expect(differencesFrom(toRecord(repaired), multiStaffs, 'repaired', 1e-5)).toEqual([]);
      expect(liveCount()).toBe(0);
    });
  }
});

// No test page has pieces of one staff side by side; reference/record_pieces.py cuts a staff in two.
const piecesCases = [
  ['two-pages', 'score', 1],
  ['rieding-op35', 'pages', 1],
] as const;
describe.skipIf(!existsSync(`${RECORDINGS}/_pieces`) || !haveModels())('joins pieces of one staff as homr does', () => {
  let horizontal: StaffRelationModel;
  beforeAll(async () => {
    horizontal = new StaffRelationModel(await createSession(modelBytes('staffPieces'), ['wasm']));
  });
  for (const [piece, variant, page] of piecesCases) {
    test(`${piece}/${variant}/${page}`, async () => {
      const recorded = loadRecording('_pieces', `${piece}/${variant}`, page, 'pieces') as Record<string, unknown>;
      const pieces = fromRecord(recorded.pieces) as Staff[];
      expect(horizontalPairs(pieces)).toEqual(recorded.pairs);
      const probabilities = await horizontal.predict(recorded.crops as NdArray, recorded.features as NdArray);
      expectSameAsRecorded(probabilities, recorded.probabilities, 'probabilities', 1e-4);
      const joined = await joinPiecesWithModel(recordedFiltered(piece, variant, page), pieces, horizontal);
      expectSameAsRecorded(toRecord(joined), recorded.joined, 'joined', 1e-5);
    });
  }
});
