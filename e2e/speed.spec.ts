import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';

interface Outcome {
  result?: { pages: { seconds: number; stages?: Record<string, number> }[] };
  seconds?: number;
  error?: unknown;
}
const read = (page: Page, providers: 'auto' | 'wasm') =>
  page.evaluate(
    (p) =>
      (window as unknown as { readPiece(s: unknown, o: unknown): Promise<Outcome> }).readPiece(
        ['/corpus/pages/two-pages/score/001.png'],
        {
          providers: p,
          timings: true,
        },
      ),
    providers,
  );

test.beforeEach(({ browserName }) => test.skip(browserName !== 'chromium', 'Measured in Chrome'));

// Targets set by the plan, on this Mac, models already loaded: a person waits for a page, not for minutes.
for (const [providers, limit] of [
  ['auto', 20],
  ['wasm', 45],
] as const)
  test(`reads a page fast enough with ${providers}`, async ({ page }) => {
    const { result, error } = await read(page, providers);
    expect(error).toBeUndefined();
    const [{ seconds, stages }] = result!.pages;
    console.log(
      `${providers}: ${seconds.toFixed(1)} s`,
      JSON.stringify(Object.fromEntries(Object.entries(stages!).map(([k, v]) => [k, Number(v.toFixed(2))]))),
    );
    expect(seconds).toBeLessThanOrEqual(limit);
  });
