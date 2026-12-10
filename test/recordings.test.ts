import { expect, test } from 'vitest';
import { loadRecording, type NdArray, recordedPages } from './recordings.ts';

const pages = recordedPages();
const recorded = test.skipIf(pages.length === 0);
if (pages.length === 0) console.warn('No recordings in .tmp/recordings: run node reference/recordAll.ts');

recorded('reads an array from a recording', () => {
  const { result } = loadRecording('triplets', 'score', 1, 'segmentation') as { result: { staff: NdArray } };
  expect(result.staff.dtype).toBe('uint8');
  expect(result.staff.shape).toHaveLength(2);
  expect(result.staff.data).toBeInstanceOf(Uint8Array);
  expect(result.staff.data.length).toBe(result.staff.shape[0] * result.staff.shape[1]);
});

recorded("reads homr's objects", () => {
  const { staffs } = loadRecording('triplets', 'score', 1, 'staffs') as { staffs: { class: string }[] };
  expect(staffs.length).toBeGreaterThan(0);
  expect(staffs.every((staff) => staff.class === 'Staff')).toBe(true);
});

recorded('lists every recorded page', () => {
  const hasPrivate = pages.some((p) => p.piece === 'christmas-songs');
  expect(pages).toHaveLength(hasPrivate ? 26 : 15);
  expect(pages).toContainEqual({ piece: 'two-pages', variant: 'scan', page: 2 });
});
