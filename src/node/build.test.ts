import { expect, test } from 'vitest';
import { staleBuild } from '../../test/build.ts';

// The tests of the Node entry that start threads, read music or run the example use the built package in dist/, and skip
// themselves where it is missing. This one fails instead, so that a stale build can't pass for the sources.
test('dist/ is built from the current sources', () => {
  expect(staleBuild()).toBeUndefined();
});
