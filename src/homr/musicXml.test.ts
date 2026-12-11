import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { loadRecording, RECORDINGS, recordedPages } from '../../test/recordings.ts';
import { fromRecord } from './model.ts';
import cases from './musicXml.cases.json' with { type: 'json' };
import { generateXml, lastTimeSignatures, type TimeSignature } from './musicXmlGenerator.ts';
import { processConcat } from './relieur.ts';
import { EncodedSymbol } from './transformer/vocabulary.ts';
import { serialize } from './xml.ts';

const pages = recordedPages();

interface PageXml {
  staffs: unknown;
  title: string;
  inheritedTimes: TimeSignature[] | null;
  xml: { xml: string };
}

const pageXml = (piece: string, variant: string, page: number) => {
  const recorded = loadRecording(piece, variant, page, 'pageXml') as unknown as PageXml;
  return generateXml({}, fromRecord(recorded.staffs) as EncodedSymbol[][], recorded.title, recorded.inheritedTimes);
};

describe.skipIf(pages.length === 0)("writes homr's MusicXML for every recorded page", () => {
  for (const { piece, variant, page } of pages)
    test(`${piece}/${variant}/${page}`, () => {
      const recorded = loadRecording(piece, variant, page, 'pageXml') as unknown as PageXml;
      expect(serialize(pageXml(piece, variant, page))).toBe(recorded.xml.xml);
    });
});

const pieces = [...new Set(pages.map(({ piece, variant }) => `${piece}/${variant}`))].filter((p) =>
  existsSync(join(RECORDINGS, p, 'pieceXml.json')),
);

describe.skipIf(pieces.length === 0)('joins pages as homr does', () => {
  for (const piece of pieces)
    test(piece, () => {
      const [name, variant] = piece.split('/');
      const trees = pages
        .filter((p) => p.piece === name && p.variant === variant)
        .sort((a, b) => a.page - b.page)
        .map((p) => pageXml(p.piece, p.variant, p.page));
      const { xml } = JSON.parse(readFileSync(join(RECORDINGS, piece, 'pieceXml.json'), 'utf8')) as { xml: string };
      expect(serialize(processConcat(trees)!)).toBe(xml);
    });
});

test('reads the last time signature of each part', () => {
  const root = generateXml({}, [[]], '');
  expect(lastTimeSignatures(root)).toEqual([['4', '4']]);
});

test('writes what no recorded page shows as homr does', () => {
  // Made with homr's own generate_xml by reference/make_xml_cases.py: octave shifts, articulations, dynamics with
  // modifiers, multi-measure rests, voltas, metronome, page layout, forwards, grace notes, cross-staff beams.
  for (const [name, c] of Object.entries(cases)) {
    const staffs = c.staffs.map((staff) => staff.map((f) => new EncodedSymbol(f[0], f[1], f[2], f[3], f[4], f[5])));
    const args = c.args as { metronome?: number; large_page?: boolean };
    const inherited = c.inherited as TimeSignature[] | null;
    expect(
      serialize(generateXml({ metronome: args.metronome, largePage: args.large_page }, staffs, name, inherited)),
      name,
    ).toBe(c.xml);
  }
});

test('stops on a grace note whose length has no note type, as homr does', () => {
  // homr raises KeyError: 12 for note_12G; writing <type /> would be invalid MusicXML.
  const clef = new EncodedSymbol('clef_G2', '_', '_', '_', '_', 'upper');
  const grace = new EncodedSymbol('note_12G', 'C5', '_', '_', '_', 'upper');
  const note = new EncodedSymbol('note_4', 'C4', '_', '_', '_', 'upper');
  expect(() => generateXml({}, [[clef, grace, note]], '')).toThrow('KeyError: 12');
});
