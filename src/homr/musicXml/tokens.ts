// Ported from homr (https://github.com/liebharc/homr), homr/music_xml/tokens.py, AGPL-3.0 with homr's exception.
// The tokens of a part as groups of symbols that start together, each with its start in the measure, and the division
// and measure lengths found from them.
import { Fraction, maxFraction, minFraction } from '../fraction.ts';
import { type EncodedSymbol, sortTokenChords } from '../transformer/vocabulary.ts';

export type TimeSignature = [string, string];

export const isTimed = (s: EncodedSymbol) => s.rhythm.startsWith('note') || s.rhythm.startsWith('rest');
/** In whole notes, 0 for grace notes. */
export const length = (s: EncodedSymbol) => s.getDuration().fraction;
const positive = (f: Fraction) => f.compare(Fraction.ZERO) > 0;

export class SymbolChord {
  constructor(
    public symbols: EncodedSymbol[],
    /** In whole notes from the start of the measure. */
    public start: Fraction = Fraction.ZERO,
  ) {}

  get rhythm() {
    return this.symbols.length ? this.symbols[0].rhythm : '';
  }
  isBarline = () => this.rhythm.includes('barline') || this.rhythm.includes('repeat');
  isNotes = () => this.symbols.length > 0 && isTimed(this.symbols[0]) && !this.isMultiRest();
  isMultiRest = () => this.symbols.length === 1 && this.rhythm.startsWith('rest') && this.rhythm.endsWith('m');
  /** Notes and rests that take time; grace notes don't. */
  timed = () => this.symbols.filter((s) => isTimed(s) && positive(length(s)));

  intoPositions(): SymbolChord[] {
    const buckets = new Map<string, EncodedSymbol[]>();
    for (const s of this.symbols) buckets.set(s.position, [...(buckets.get(s.position) ?? []), s]);
    const chords = [...buckets.values()].map((s) => new SymbolChord(s, this.start));
    // Voices of only rests go first (a stable sort, as Python's).
    const onlyRests = (c: SymbolChord) => c.symbols.every((s) => s.rhythm.startsWith('rest'));
    return [...chords.filter(onlyRests), ...chords.filter((c) => !onlyRests(c))];
  }
}

/** Groups with their start times. */
export function groupIntoChords(voice: EncodedSymbol[]): SymbolChord[] {
  const groups = splitMixedChords(sortTokenChords(voice).map((s) => new SymbolChord(s)));
  setStartTimes(groups);
  return groups;
}

/**
 * Tokens say which notes start together, not when. A group starts when the earliest still-sounding note ends, but not
 * before the earlier notes of its own positions have ended.
 */
function setStartTimes(groups: SymbolChord[]) {
  let time = Fraction.ZERO;
  let sounding: Fraction[] = [];
  let voiceFree = new Map<string, Fraction>();
  for (const group of groups) {
    if (group.isBarline()) {
      group.start = time;
      time = Fraction.ZERO;
      sounding = [];
      voiceFree = new Map();
      continue;
    }
    const timed = group.isNotes() ? group.timed() : [];
    const free = timed.length
      ? maxFraction(timed.map((s) => voiceFree.get(s.position) ?? Fraction.ZERO))
      : Fraction.ZERO;
    time = maxFraction([time, free]);
    sounding = sounding.filter((end) => end.compare(time) > 0);
    group.start = time;
    if (!timed.length) continue;
    // A position can hold notes of different lengths: the shortest one frees it.
    const byLength = [...timed].sort((a, b) => length(b).compare(length(a)));
    for (const s of byLength) voiceFree.set(s.position, time.add(length(s)));
    sounding.push(...timed.map((s) => time.add(length(s))));
    time = minFraction(sounding);
    sounding = sounding.filter((end) => end.compare(time) > 0);
  }
}

const BEFORE_NOTES_ORDER = ['clef', 'keySignature', 'timeSignature'];

/** A clef, key, time signature or bar line joined to a chord of notes is split off: signs before, bar lines after. */
function splitMixedChord(symbols: EncodedSymbol[]): EncodedSymbol[][] {
  const notes = symbols.filter(isTimed);
  if (!notes.length || notes.length === symbols.length) return [symbols];
  const others = symbols.filter((s) => !isTimed(s));
  const after = others.filter((s) => s.rhythm.includes('barline') || s.rhythm.includes('repeat'));
  const before = new Map<string, EncodedSymbol[]>();
  for (const s of others)
    if (!after.some((a) => a.equals(s))) {
      const kind = s.rhythm.split('_')[0].split('/')[0];
      before.set(kind, [...(before.get(kind) ?? []), s]);
    }
  const rank = (kind: string) =>
    BEFORE_NOTES_ORDER.includes(kind) ? BEFORE_NOTES_ORDER.indexOf(kind) : BEFORE_NOTES_ORDER.length;
  const ordered = [...before.keys()].sort((a, b) => rank(a) - rank(b));
  return [...ordered.map((kind) => before.get(kind)!), notes, ...after.map((s) => [s])];
}

export function splitMixedChords(groups: SymbolChord[]): SymbolChord[] {
  const result: SymbolChord[] = [];
  let splitBarline = false;
  for (const group of groups) {
    const parts = splitMixedChord(group.symbols);
    if (splitBarline && group.isBarline() && parts.length === 1) {
      // The bar line split off the previous chord and this one are the same: keep one, preferring a repeat or double.
      if (group.rhythm === 'barline' && result[result.length - 1].rhythm !== 'barline') {
        splitBarline = false;
        continue;
      }
      result.pop();
    }
    result.push(...parts.map((p) => new SymbolChord(p)));
    splitBarline = parts.length > 1 && result[result.length - 1].isBarline();
  }
  return result;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const lcm = (values: number[]) => values.reduce((a, b) => (a / gcd(a, b)) * b, 1);

/** NumPy's median of Fractions: exact, the mean of the two middle ones. */
function median(values: Fraction[]): Fraction {
  const sorted = [...values].sort((a, b) => a.compare(b));
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : sorted[middle - 1].add(sorted[middle]).div(new Fraction(2));
}

/**
 * The division, one measure length per time signature (estimated from the measures up to the next one), and the
 * length of the measures before the first time signature.
 */
export function divisionAndMeasureLengths(groups: SymbolChord[]): [number, Fraction[], Fraction] {
  const lengths = [new Fraction(1, 4), ...groups.filter((g) => g.isNotes()).flatMap((g) => g.timed().map(length))];
  const division = lcm(lengths.map((d) => d.denominator));
  const segments: Fraction[][] = [[]];
  let leading: Fraction[] = [];
  let hasTimeSignature = false;
  let end = Fraction.ZERO;
  for (const group of groups) {
    if (group.rhythm.startsWith('timeSignature')) {
      if (positive(end)) {
        segments[segments.length - 1].push(end);
        end = Fraction.ZERO;
      }
      if (hasTimeSignature) segments.push([]);
      else leading = [...segments[0]];
      hasTimeSignature = true;
    } else if (group.isBarline()) {
      if (positive(end)) segments[segments.length - 1].push(end);
      end = Fraction.ZERO;
    } else if (group.isNotes()) end = maxFraction([end, ...group.timed().map((s) => group.start.add(length(s)))]);
  }
  if (positive(end)) segments[segments.length - 1].push(end);
  const all = segments.flat();
  if (!all.length) return [division, segments.map(() => new Fraction(1)), new Fraction(1)];
  // A time signature without measures after it, such as a courtesy one, belongs to the measures of the next one.
  const result: Fraction[] = [];
  let following = median(all);
  for (const segment of [...segments].reverse()) {
    if (segment.length) following = median(segment);
    result.push(following);
  }
  result.reverse();
  return [division, result, leading.length ? median(leading) : result[0]];
}

/** Beats and beat type of a time signature token; without a numerator, the beats come from the measure length. */
export function timeSignatureOf(rhythm: string, measureLength: Fraction): [number, number] {
  const [numerator, denominatorText] = rhythm.slice('timeSignature'.length).split('/');
  const denominator = Number.parseInt(denominatorText, 10);
  if (numerator) return [Number.parseInt(numerator, 10), denominator];
  for (const candidate of [denominator, 2 * denominator, 4 * denominator]) {
    const beats = measureLength.mul(new Fraction(candidate));
    if (beats.denominator === 1 && candidate <= 16) return [Math.max(beats.numerator, 1), candidate];
  }
  // An unusual length, likely a wrong estimate. Python's round of a Fraction: half to even.
  return [Math.max(roundFraction(measureLength.mul(new Fraction(denominator))), 1), denominator];
}

function roundFraction(f: Fraction): number {
  const floor = Math.floor(f.numerator / f.denominator);
  const twice = 2 * (f.numerator - floor * f.denominator);
  if (twice < f.denominator) return floor;
  if (twice > f.denominator) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Whether a time signature comes before the first note, rest or bar line. */
export function startsWithTimeSignature(groups: SymbolChord[]): boolean {
  for (const group of groups) {
    if (group.rhythm.startsWith('timeSignature')) return true;
    if (['note', 'rest', 'measureRest'].some((p) => group.rhythm.startsWith(p)) || group.isBarline()) return false;
  }
  return false;
}

export function timeSignatureLength(time: TimeSignature | null | undefined): Fraction | null {
  if (!time) return null;
  const [beats, beatType] = time.map((t) => (/^\s*[-+]?\d+\s*$/.test(t) ? Number.parseInt(t, 10) : Number.NaN));
  if (Number.isNaN(beats) || Number.isNaN(beatType) || beatType === 0) return null;
  const result = new Fraction(beats, beatType);
  return result.compare(Fraction.ZERO) > 0 ? result : null;
}
