import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { listPieces } from '../corpus/pieces.ts';
import { differences, musicOf } from '../test/sameMusic.ts';
import { expect, test } from './test.ts';

interface Outcome {
  result?: { musicXml: string };
  seconds?: number;
  error?: { kind?: string; message: string };
}
const read = (page: Page, files: string[], providers: 'auto' | 'wasm') =>
  page.evaluate(
    ([f, p]) =>
      (window as unknown as { readPiece(s: unknown, o: unknown): Promise<Outcome> }).readPiece(f, { providers: p }),
    [files, providers] as const,
  );

/** homr's answer for a piece: in corpus/reference, or next to a private piece, out of git. */
const referenceOf = (name: string, kind: string, variant: string) =>
  kind === 'private'
    ? join('corpus', 'private', name, 'reference', `${variant}.musicxml`)
    : join('corpus', 'reference', name, `${variant}.musicxml`);

/** Every browser reads these; Chrome reads them all, on both kinds of provider. */
const EVERY_BROWSER = ['two-pages/score', 'two-pages/scan', 'rieding-op35/pages'];

for (const piece of listPieces('corpus'))
  for (const [variant, files] of Object.entries(piece.variants)) {
    const key = `${piece.name}/${variant}`;
    const reference = referenceOf(piece.name, piece.kind, variant);
    for (const providers of ['auto', 'wasm'] as const)
      test(`reads ${key} as homr does, with ${providers}`, async ({ page, browserName }) => {
        test.skip(!existsSync(reference), 'No answer for this piece here');
        test.skip(
          browserName !== 'chromium' && (providers === 'wasm' || !EVERY_BROWSER.includes(key)),
          'Chrome reads the rest',
        );
        const { result, error, seconds } = await read(
          page,
          files.map((f) => `/${f}`),
          providers,
        );
        expect(error).toBeUndefined();
        console.log(`${browserName} ${providers} ${key}: ${seconds?.toFixed(1)} s`);
        // A difference on WebGPU is understood before release, not waved through: it is printed here.
        expect(differences(musicOf(readFileSync(reference, 'utf8')), musicOf(result!.musicXml))).toEqual([]);
      });
  }
