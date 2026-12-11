// Ported from homr (https://github.com/liebharc/homr), homr/triplet_restoration.py, AGPL-3.0 with homr's exception.
// Restores triplets printed without their "3", which the transformer reads as plain notes: for every measure that
// doesn't add up, three notes in a row of the same plain value become a triplet if that leaves fewer places where a
// voice doesn't carry on (see homr's module docstring).
import { Fraction, maxFraction, minFraction } from './fraction.ts';
import { type EncodedSymbol, sortTokenChords } from './transformer/vocabulary.ts';

/** A note or rest of a measure: its voice, its duration and its index among the symbols. */
type Note = [voice: string, duration: Fraction, index: number];
type Measure = Note[][];
/** The indices of three chords' notes, and whether they start off the beat. */
type Three = [indices: number[], offBeat: boolean];

const MAX_THREES_IN_A_ROW = 4;
const MIN_TRIPLETS_ON_A_PAGE = 3;
const MAX_MEASURE_LENGTH = new Fraction(2);
const PLAIN = /^(note|rest)_(4|8|16|32|64)$/;

const setKey = (indices: Iterable<number>) => [...new Set(indices)].sort((a, b) => a - b).join(',');

function asTriplet(symbol: EncodedSymbol): EncodedSymbol {
  const match = PLAIN.exec(symbol.rhythm);
  if (match === null) return symbol;
  const result = symbol.copy();
  result.rhythm = `${match[1]}_${Math.floor((Number(match[2]) * 3) / 2)}`;
  result._duration = null;
  return result;
}

function splitIntoMeasures(symbols: EncodedSymbol[]): Measure[] {
  const indexOf = new Map(symbols.map((s, i) => [s, i]));
  const measures: Measure[] = [[]];
  for (const chord of sortTokenChords(symbols)) {
    const rhythm = chord[0].rhythm;
    if (rhythm.includes('barline') || rhythm.includes('repeat')) measures.push([]);
    else if ((rhythm.startsWith('note') || rhythm.startsWith('rest')) && !rhythm.endsWith('m'))
      measures[measures.length - 1].push(
        chord
          .filter((s) => s.rhythm.startsWith('note') || s.rhythm.startsWith('rest'))
          .map((s): Note => [s.position, s.getDuration().fraction, indexOf.get(s)!]),
      );
  }
  return measures;
}

/** Times the measure as the MusicXML generator does: a chord starts when the earliest sounding note ends. */
function* play(measure: Measure, triplets: Set<number> = new Set()): Generator<[Fraction, [string, Fraction][]]> {
  let clock = Fraction.ZERO;
  let sounding: Fraction[] = [];
  const twoThirds = new Fraction(2, 3);
  for (const chord of measure) {
    const notes: [string, Fraction][] = [];
    for (const [voice, duration, index] of chord) {
      const played = triplets.has(index) ? duration.mul(twoThirds) : duration;
      if (played.compare(Fraction.ZERO) > 0) notes.push([voice, clock.add(played)]);
    }
    yield [clock, notes];
    if (notes.length) {
      sounding.push(...notes.map(([, end]) => end));
      clock = minFraction(sounding.filter((end) => end.compare(clock) > 0));
      sounding = sounding.filter((end) => end.compare(clock) > 0);
    }
  }
}

/** The places where a voice doesn't carry on where it ended, or ends before the measure: how many, how big. */
function countBreaks(measure: Measure, triplets: Set<number> = new Set()): [number, Fraction] {
  const endOfVoice = new Map<string, Fraction>();
  let breaks = 0;
  let size = Fraction.ZERO;
  for (const [start, notes] of play(measure, triplets)) {
    const ends = new Map<string, Fraction>();
    for (const [voice, end] of notes) ends.set(voice, ends.has(voice) ? maxFraction([ends.get(voice)!, end]) : end);
    for (const voice of ends.keys())
      if (endOfVoice.has(voice) && !endOfVoice.get(voice)!.equals(start)) {
        breaks++;
        size = size.add(start.sub(endOfVoice.get(voice)!).abs());
      }
    for (const [voice, end] of ends) endOfVoice.set(voice, end);
  }
  if (endOfVoice.size) {
    const endOfMeasure = maxFraction([...endOfVoice.values()]);
    for (const end of endOfVoice.values())
      if (!end.equals(endOfMeasure)) {
        breaks++;
        size = size.add(endOfMeasure.sub(end));
      }
  }
  return [breaks, size];
}

function getLength(measure: Measure): Fraction {
  const ends = [...play(measure)].flatMap(([, notes]) => notes.map(([, end]) => end));
  return ends.length ? maxFraction(ends) : Fraction.ZERO;
}

type ThreesByPlace = Map<string, { places: number[]; value: string; three: Three }>;

/** Three chords in a row in one voice with the same plain value; voices through the same chords form one three. */
function findSingleThrees(measure: Measure, symbols: EncodedSymbol[]): ThreesByPlace {
  const found: ThreesByPlace = new Map();
  const voices = [...new Set(measure.flatMap((chord) => chord.map(([voice]) => voice)))].sort();
  for (const voice of voices) {
    const chords = measure
      .map((chord, place): [number, number[]] => [
        place,
        chord.filter(([v]) => v === voice).map(([, , index]) => index),
      ])
      .filter(([, notes]) => notes.length);
    const values = chords.map(([, notes]) => {
      const matches = notes.map((index) => PLAIN.exec(symbols[index].rhythm));
      const plain = new Set(matches.filter((m) => m !== null).map((m) => m![2]));
      return matches.every(Boolean) && plain.size === 1 ? [...plain][0] : null;
    });
    let startOfRun = 0;
    for (const [i, value] of values.entries()) {
      if (i > 0 && (value === null || value !== values[i - 1])) startOfRun = i;
      if (value === null || !(values.slice(i, i + 3).length === 3 && values.slice(i, i + 3).every((v) => v === value)))
        continue;
      const inVoice = chords.slice(i, i + 3).flatMap(([, notes]) => notes);
      if (!inVoice.some((index) => symbols[index].rhythm.startsWith('note'))) continue;
      const places = chords.slice(i, i + 3).map(([place]) => place);
      const key = `${places.join(',')}|${value}`;
      const existing = found.get(key);
      const indices = [...new Set([...(existing?.three[0] ?? []), ...inVoice])];
      found.set(key, { places, value, three: [indices, (existing?.three[1] ?? false) || (i - startOfRun) % 3 !== 0] });
    }
  }
  for (const entry of found.values()) entry.three[0] = [...entry.three[0]].sort((a, b) => a - b);
  return found;
}

/** Extends each run of threes by the three that follows it directly in the same voices. */
function addFollowingThree(
  inARow: ThreesByPlace,
  single: ThreesByPlace,
  measure: Measure,
  symbols: EncodedSymbol[],
): ThreesByPlace {
  const longer: ThreesByPlace = new Map();
  for (const { places, value, three } of inARow.values()) {
    const [indices, offBeat] = three;
    const voices = new Set(indices.map((index) => symbols[index].position));
    let nextPlace: number | null = null;
    for (let place = places[places.length - 1] + 1; place < measure.length; place++)
      if (measure[place].some(([voice]) => voices.has(voice))) {
        nextPlace = place;
        break;
      }
    for (const next of single.values()) {
      const nextVoices = new Set(next.three[0].map((index) => symbols[index].position));
      if (
        next.value === value &&
        next.places[0] === nextPlace &&
        !next.three[0].some((i) => indices.includes(i)) &&
        nextVoices.size === voices.size &&
        [...nextVoices].every((v) => voices.has(v))
      ) {
        const allPlaces = [...places, ...next.places];
        longer.set(`${allPlaces.join(',')}|${value}`, {
          places: allPlaces,
          value,
          three: [[...new Set([...indices, ...next.three[0]])].sort((a, b) => a - b), offBeat],
        });
      }
    }
  }
  return longer;
}

/** The threes of a measure, and threes that follow each other directly as one; sorted by their indices. */
function findThrees(measure: Measure, symbols: EncodedSymbol[]): Three[] {
  const single = findSingleThrees(measure, symbols);
  // A dict keyed by the frozenset of indices: the first off_beat seen for a set wins (dict() then setdefault).
  const threes = new Map<string, Three>();
  for (const { three } of single.values()) threes.set(setKey(three[0]), [three[0], three[1]]);
  let inARow = single;
  for (let k = 0; k < MAX_THREES_IN_A_ROW - 1; k++) {
    inARow = addFollowingThree(inARow, single, measure, symbols);
    for (const { three } of inARow.values())
      if (!threes.has(setKey(three[0]))) threes.set(setKey(three[0]), [three[0], three[1]]);
  }
  return [...threes.values()].sort((a, b) => compareLists(a[0], b[0]));
}

function compareLists(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/** Python's order of ((breaks, size), off_beat, sorted indices). */
function compareTrials(a: [[number, Fraction], boolean, number[]], b: [[number, Fraction], boolean, number[]]): number {
  return a[0][0] - b[0][0] || a[0][1].compare(b[0][1]) || Number(a[1]) - Number(b[1]) || compareLists(a[2], b[2]);
}

/** Takes threes as triplets, the most helpful first, while each leaves fewer places where a voice doesn't carry on. */
function chooseTriplets(measure: Measure, symbols: EncodedSymbol[]): number[][] {
  const chosen: number[][] = [];
  let triplets = new Set<number>();
  let breaks = countBreaks(measure);
  if (breaks[0] === 0 || getLength(measure).compare(MAX_MEASURE_LENGTH) > 0) return [];
  const threes = findThrees(measure, symbols);
  for (;;) {
    const trials = threes
      .filter(([indices]) => !indices.some((i) => triplets.has(i)))
      .map(([indices, offBeat]) => {
        const trial: [[number, Fraction], boolean, number[]] = [
          countBreaks(measure, new Set([...triplets, ...indices])),
          offBeat,
          indices,
        ];
        return trial;
      });
    if (!trials.length) break;
    const best = trials.reduce((a, b) => (compareTrials(b, a) < 0 ? b : a));
    if (best[0][0] >= breaks[0]) break;
    chosen.push(best[2]);
    triplets = new Set([...triplets, ...best[2]]);
    breaks = best[0];
  }
  return chosen;
}

const noteValue = (symbols: EncodedSymbol[], indices: number[]) => symbols[Math.min(...indices)].rhythm.split('_')[1];

/** The symbols of one voice of a page, with the triplets that were read as plain notes restored. */
export function restoreUnmarkedTriplets(symbols: EncodedSymbol[]): EncodedSymbol[] {
  const chosen = splitIntoMeasures(symbols).map((measure) => chooseTriplets(measure, symbols));
  const shown = new Map<string, number>();
  for (const inMeasure of chosen)
    for (const indices of inMeasure)
      shown.set(noteValue(symbols, indices), (shown.get(noteValue(symbols, indices)) ?? 0) + 1);
  const triplets = new Set(
    chosen.flatMap((inMeasure) =>
      inMeasure.filter((indices) => (shown.get(noteValue(symbols, indices)) ?? 0) >= MIN_TRIPLETS_ON_A_PAGE).flat(),
    ),
  );
  return symbols.map((symbol, i) => (triplets.has(i) ? asTriplet(symbol) : symbol));
}
