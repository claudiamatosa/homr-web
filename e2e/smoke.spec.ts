import { expect, test } from './test.ts';

test('starts the worker and loads OpenCV.js and a model under a strict policy', async ({ page }) => {
  const answer = await page.evaluate(() => (window as unknown as { smoke(): Promise<unknown> }).smoke());
  expect(answer).toEqual({ type: 'smoke', cv: true, session: true });
});
