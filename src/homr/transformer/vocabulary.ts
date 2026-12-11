// Ported from homr (https://github.com/liebharc/homr), homr/transformer/vocabulary.py, AGPL-3.0 with homr's
// exception. The vocabularies themselves are exported from homr by reference/export_vocabulary.py.
import type { Point } from '../boundingBoxes.ts';
import { registerClass } from '../model.ts';
import type { NdArray } from '../ndarray.ts';
import vocabulary from './vocabulary.json' with { type: 'json' };

export const nonote = '.';
/** For decorations of a note, if there is none. */
export const empty = '_';

export type Branch = 'rhythm' | 'pitch' | 'lift' | 'articulation' | 'slur' | 'position';
export const VOCABULARY: Record<Branch, Record<string, number>> = vocabulary;
export const INVERSE: Record<Branch, Map<number, string>> = Object.fromEntries(
  Object.entries(vocabulary).map(([branch, tokens]) => [
    branch,
    new Map(Object.entries(tokens).map(([token, index]) => [index, token])),
  ]),
) as Record<Branch, Map<number, string>>;

export const isLowerPosition = (position: string) => position.startsWith('lower');
export const isUpperOrHasNoPosition = (position: string) => !isLowerPosition(position);
export const hasRhythmSymbolAPosition = (rhythm: string) =>
  ['note', 'rest', 'clef', 'dynamic', 'octaveShift'].some((p) => rhythm.startsWith(p));

export const DYNAMICS_MODIFIER = [
  'piu',
  'dolce',
  'poco',
  'espress',
  'subito',
  'atempo',
  'leggiero',
  'pocopiu',
  'sempre',
];
/** Clefs with a small 8 above or below. Pitches are written pitches; the MusicXML writer makes them sounding. */
export const OCTAVE_CLEFS = ['clef_G2_8vb', 'clef_G2_8va', 'clef_F4_8vb', 'clef_F4_8va'];
/** An octave shift lasts until octaveShiftStop or the end of the staff. */
export const OCTAVE_SHIFTS = ['octaveShift_8va', 'octaveShift_8vb'];
export const OCTAVE_SHIFT_STOP = 'octaveShiftStop';

/** Articulations joined by _, keeping dynamic modifiers such as dynamic_dolce together. */
export function splitArticulations(articulation: string): string[] {
  const parts = articulation.split('_').filter(Boolean);
  const result: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === 'dynamic' && i + 1 < parts.length && DYNAMICS_MODIFIER.includes(parts[i + 1])) {
      result.push(`dynamic_${parts[i + 1]}`);
      i++;
    } else result.push(parts[i]);
  }
  return result;
}

/** A musical symbol split into the decoder's branches. */
export class EncodedSymbol {
  /** From the transformer's attention: imprecise, ordered as the image patches are scanned. */
  coordinates: NdArray | Point | null;
  /** The coordinates mapped back to the image given to homr. */
  imageCoordinates: Point | null = null;
  _duration: unknown = null;

  constructor(
    public rhythm: string,
    public pitch = nonote,
    public lift = nonote,
    public articulation = nonote,
    public slur = nonote,
    public position = nonote,
    coordinates: NdArray | Point | null = null,
  ) {
    this.coordinates = coordinates;
  }

  /** Python's copy.copy: a new symbol with the same fields. */
  copy(): EncodedSymbol {
    return Object.assign(Object.create(EncodedSymbol.prototype), this);
  }

  isTuplet(): boolean {
    return this.removeTuplet().rhythm !== this.rhythm;
  }

  removeTuplet(): EncodedSymbol {
    const match = /^(note|rest)_(\d+)(.*)$/s.exec(this.rhythm);
    // The number of a multirest, such as rest_5m, counts measures.
    if (!match || match[3] === 'm') return this;
    let duration = Number(match[2]);
    if (duration % 3 === 0) duration = Math.floor(duration / 3) * 2;
    else if (duration % 5 === 0) duration = Math.floor(duration / 5) * 4;
    else if (duration % 7 === 0) duration = Math.floor(duration / 7) * 4;
    else return this;
    const result = this.copy();
    result.rhythm = `${match[1]}_${duration}${match[3]}`;
    result._duration = null;
    return result;
  }

  changeLift(lift: string): EncodedSymbol {
    const result = this.copy();
    result.lift = lift;
    return result;
  }

  toUpperPosition(): EncodedSymbol {
    if (isUpperOrHasNoPosition(this.position)) return this;
    const result = this.copy();
    result.position = this.position.replace('lower', 'upper');
    return result;
  }

  isValid(): boolean {
    const hasPosition = hasRhythmSymbolAPosition(this.rhythm);
    return [this.lift, this.articulation, this.pitch, this.slur, this.position].every(
      (s) => (s !== nonote) === hasPosition,
    );
  }

  addArticulations(articulations: string[]): EncodedSymbol {
    const result = this.copy();
    result.articulation = [...articulations, ...splitArticulations(this.articulation)].sort().join('_');
    return result;
  }

  addSlurs(slurs: string[]): EncodedSymbol {
    const result = this.copy();
    result.slur = [...slurs, ...this.slur.split('_').filter(Boolean)].sort().join('_');
    return result;
  }

  stripArticulations(toBeRemoved: string[], removeAll = false): [string[], EncodedSymbol] {
    if (this.articulation === nonote && !hasRhythmSymbolAPosition(this.rhythm)) return [[], this.copy()];
    const stripped: string[] = [];
    const remaining: string[] = [];
    for (const a of splitArticulations(this.articulation))
      (removeAll || toBeRemoved.includes(a) ? stripped : remaining).push(a);
    const result = this.copy();
    result.articulation = remaining.length ? remaining.join('_') : empty;
    return [stripped, result];
  }

  stripSlurs(toBeRemoved: string[], removeAll = false): [string[], EncodedSymbol] {
    if (this.slur === nonote && !hasRhythmSymbolAPosition(this.rhythm)) return [[], this.copy()];
    const stripped: string[] = [];
    const remaining: string[] = [];
    for (const s of this.slur.split('_').filter(Boolean))
      (removeAll || toBeRemoved.includes(s) ? stripped : remaining).push(s);
    const result = this.copy();
    result.slur = remaining.length ? remaining.join('_') : empty;
    return [stripped, result];
  }

  toString(): string {
    return [this.rhythm, this.pitch, this.lift, this.articulation, this.slur, this.position].join(' ');
  }

  /** Python's == and hash: the same six fields. */
  get key(): string {
    return this.toString();
  }

  equals(other: unknown): boolean {
    return other instanceof EncodedSymbol && other.key === this.key;
  }
}
registerClass('EncodedSymbol', EncodedSymbol);
