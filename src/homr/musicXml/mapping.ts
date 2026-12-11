// Ported from homr (https://github.com/liebharc/homr), homr/music_xml/mapping.py, AGPL-3.0 with homr's exception.
// Tokens to what the MusicXML generator writes. The parser's inverse tables are left out: nothing here reads MusicXML.

/** Container ("" for a direct child of <notations>) and tag. */
export const ARTICULATIONS: Record<string, [string, string]> = {
  fermata: ['', 'fermata'],
  arpeggiate: ['', 'arpeggiate'],
  accent: ['articulations', 'accent'],
  accentStrong: ['articulations', 'strong-accent'],
  mordent: ['articulations', 'mordent'],
  staccato: ['articulations', 'staccato'],
  staccatissimo: ['articulations', 'staccatissimo'],
  tenuto: ['articulations', 'tenuto'],
  breathMark: ['articulations', 'breath-mark'],
  caesura: ['articulations', 'caesura'],
  doit: ['articulations', 'doit'],
  trill: ['ornaments', 'trill-mark'],
  turn: ['ornaments', 'inverted-turn'],
  tremolo: ['ornaments', 'tremolo'],
};

export const BEAMS: Record<string, string> = { beamStart: 'begin', beamContinue: 'continue', beamStop: 'end' };
export const BEAMS_PER_TYPE: Record<string, number> = { eighth: 1, '16th': 2, '32nd': 3, '64th': 4, '128th': 5 };
export const DURATION_NAMES: Record<number, string> = {
  0: 'breve',
  1: 'whole',
  2: 'half',
  4: 'quarter',
  8: 'eighth',
  16: '16th',
  32: '32nd',
  64: '64th',
  128: '128th',
};
export const LIFT_TO_ALTER: Record<string, number> = { N: 0, '#': 1, '##': 2, b: -1, bb: -2 };
/** The first spelling of each alter, as homr writes it. */
export const ALTER_TO_ACCIDENTAL: Record<number, string> = {
  0: 'natural',
  1: 'sharp',
  [-1]: 'flat',
  2: 'double-sharp',
  [-2]: 'flat-flat',
};
export const BAR_STYLES: Record<string, string> = { bolddoublebarline: 'heavy-heavy', doublebarline: 'light-light' };

/** A lookup that fails as a Python dict does when the key is missing, instead of giving undefined. */
export function at<V>(table: Record<string | number, V>, key: string | number): V {
  if (!Object.hasOwn(table, key)) throw new Error(`KeyError: ${typeof key === 'string' ? `'${key}'` : key}`);
  return table[key];
}
