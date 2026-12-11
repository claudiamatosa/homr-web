import { beforeAll, test } from 'vitest';
import { expectSameAsRecorded } from '../../test/compare.ts';
import { loadRecording, recordedPages } from '../../test/recordings.ts';
import { loadCv } from './cv.ts';
import { fromRecord, toRecord } from './model.ts';

beforeAll(loadCv);
const recorded = test.skipIf(recordedPages().length === 0);

recorded("rebuilds homr's staffs, notes and boxes from a recording", () => {
  for (const page of recordedPages().filter((p) => !p.piece.startsWith('christmas'))) {
    const { staffs, notes, barLineBoxes } = loadRecording(page.piece, page.variant, page.page, 'staffs');
    for (const value of [staffs, notes, barLineBoxes]) {
      const rebuilt = fromRecord(value);
      expectSameAsRecorded(toRecord(rebuilt), value, `${page.piece}/${page.variant}/${page.page}`);
    }
  }
});
