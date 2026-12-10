import { expect, test } from 'vitest';
import { drawingProblem } from './drawing.ts';

const recorded = { chromium: '159.0.8154.6', platform: 'darwin', arch: 'arm64' };

test('draws on the machine the pages were recorded on', () => {
  expect(drawingProblem(recorded, recorded)).toBeUndefined();
});

test('refuses another Chromium', () => {
  expect(drawingProblem(recorded, { ...recorded, chromium: '160.0.1.0' })).toContain('Chromium 159.0.8154.6');
});

test('refuses another kind of computer, where the same Chromium can draw differently', () => {
  expect(drawingProblem(recorded, { ...recorded, platform: 'linux', arch: 'x64' })).toContain('darwin arm64');
});
