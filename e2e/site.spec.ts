import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { differences, musicOf } from '../test/sameMusic.ts';

/** Answers the downloads from Hugging Face with the prepared models; the site is served without headers, as on GitHub Pages. */
const withModels = (page: Page) =>
  page.route('https://huggingface.co/**', (route) =>
    route.fulfill({
      path: `.tmp/models-out/${route.request().url().split('/').at(-1)}`,
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  );
let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
});

test('documents the library, with every link on the page leading somewhere', async ({ page }) => {
  await page.goto('/site/');
  await expect(page.getByRole('heading', { level: 1, name: 'homr-web' })).toBeVisible();
  await expect(page.getByText("from '@claudiamatosa/homr-web'").first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Models' }).getByRole('row')).toHaveCount(7);
  expect(await page.content()).not.toMatch(/<!-- (models|example)/);
  const missing = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')]
      .map((a) => a.getAttribute('href')!.slice(1))
      .filter((id) => !document.getElementById(id)),
  );
  expect(missing).toEqual([]);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  expect((await page.request.get('/site/licenses.md')).ok()).toBe(true);
  await page.getByRole('link', { name: 'Try it with a file' }).click();
  await expect(page.getByRole('heading', { name: 'Try it with a file' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('reads the example scan', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Every browser reads the corpus in corpus.spec');
  await withModels(page);
  await page.goto('/site/try.html');
  await page.getByRole('button', { name: 'Use an example scan' }).click();
  const download = page.getByRole('button', { name: 'Download MusicXML' });
  await expect(download).toBeVisible({ timeout: 5 * 60_000 });
  const downloading = page.waitForEvent('download');
  await download.click();
  const xml = readFileSync(await (await downloading).path(), 'utf8');
  const reference = readFileSync('corpus/reference/ode-violin-piano/scan.musicxml', 'utf8');
  expect(differences(musicOf(reference), musicOf(xml))).toEqual([]);
  expect(problems).toEqual([]);
});

test('explains a file that can’t be read, and stops when asked', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'The page does the same in every browser');
  await withModels(page);
  await page.goto('/site/try.html');
  const input = page.getByLabel('PDF or pictures, in page order');
  await input.setInputFiles('corpus/fixtures/locked.pdf');
  await expect(page.getByRole('status')).toContainText('can’t be opened', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Use an example scan' }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('status')).toHaveText('Stopped.');
  await expect(input).toBeEnabled();
});

test('turns the graphics card off when asked, and reads the example scan', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'The switch is for phones, which use this engine');
  await page.goto('/site/try.html');
  const note = page.getByText('The graphics card is off on this page');
  await expect(note).toBeHidden();
  await withModels(page);
  await page.getByRole('link', { name: 'try without the graphics card' }).click();
  await expect(page).toHaveURL(/providers=wasm/);
  await expect(note).toBeVisible();
  await page.getByRole('button', { name: 'Use an example scan' }).click();
  await expect(page.getByRole('button', { name: 'Download MusicXML' })).toBeVisible({ timeout: 10 * 60_000 });
  await expect(page.getByRole('status')).toContainText('Done: 1 page');
  expect(problems).toEqual([]);
});

test('says when the models can’t be downloaded', async ({ page }) => {
  await page.route('https://huggingface.co/**', (route) => route.abort());
  await page.goto('/site/try.html');
  await page.getByRole('button', { name: 'Use an example scan' }).click();
  await expect(page.getByRole('status')).toContainText('couldn’t be loaded');
});
