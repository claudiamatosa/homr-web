// Ported from homr (https://github.com/liebharc/homr), homr/number_recognition.py, AGPL-3.0 with homr's exception.
// Reads the numbers of time signatures and multi-measure rests, which the transformer can't: a small CNN reads a crop
// of the staff around the symbol.
import { cv, mat, matFromArray, withMats } from './cv.ts';
import { Fraction, sumFractions } from './fraction.ts';
import type { Image } from './image.ts';
import { BarLine, type Staff } from './model.ts';
import type { Session } from './onnx.ts';
import { mean, median, pyRound } from './python.ts';
import { type EncodedSymbol, nonote } from './transformer/vocabulary.ts';

const CROP_PX = 8;
const CROP_HALF_WIDTH = 3;
const CROP_ABOVE = 5;
const CROP_BELOW = 1;
const CROP_WIDTH = 2 * CROP_HALF_WIDTH * CROP_PX;
const CROP_HEIGHT = (CROP_ABOVE + 4 + CROP_BELOW) * CROP_PX;
const DENOMINATORS = [0, 1, 2, 4, 8, 16, 32];
const READ_DENOMINATORS = [2, 4, 8, 16];
/** A reading is used above this probability. */
const MIN_PROBABILITY = 0.6;
const f = Math.fround;

export interface StaffLines {
  top: number;
  unit: number;
}

/** The five lines closest to the vertical centre of the staff image. */
export function staffLines(staff: Staff, height: number): StaffLines {
  const lengths = staff.grid.map((p) => p.y.length);
  // max(set(lengths), key=lengths.count): the first most common, in the set's order (ascending for small ints).
  const unique = [...new Set(lengths)].sort((a, b) => a - b);
  const length = unique.reduce((best, l) =>
    lengths.filter((x) => x === l).length > lengths.filter((x) => x === best).length ? l : best,
  );
  const points = staff.grid.filter((p) => p.y.length === length);
  const ys = Array.from({ length }, (_, i) => median(points.map((p) => p.y[i])));
  const groups: number[][] = [];
  for (let i = 0; i < length; i += 5) groups.push(ys.slice(i, i + 5));
  const group = groups.reduce((best, g) =>
    Math.abs(mean(g) - height / 2) < Math.abs(mean(best) - height / 2) ? g : best,
  );
  return { top: group[0], unit: median(group.slice(1).map((y, i) => y - group[i])) };
}

/** Ink as 1, background as 0, by Otsu's threshold. */
function binarize(gray: Image): Uint8Array {
  return withMats((keep) => {
    const src = keep(mat(gray.height, gray.width, cv().CV_8UC1));
    src.data.set(gray.data);
    const out = keep(mat());
    cv().threshold(src, out, 0, 1, cv().THRESH_BINARY_INV + cv().THRESH_OTSU);
    return (out.data as Uint8Array).slice();
  });
}

/** The model's input around x, white outside the image. */
export function cropAt(gray: Image, x: number, lines: StaffLines): Uint8Array {
  const scale = CROP_PX / lines.unit;
  const matrix = [scale, 0, CROP_WIDTH / 2 - x * scale, 0, scale, CROP_ABOVE * CROP_PX - lines.top * scale].map(f);
  return withMats((keep) => {
    const src = keep(mat(gray.height, gray.width, cv().CV_8UC1));
    src.data.set(gray.data);
    const out = keep(mat());
    cv().warpAffine(
      src,
      out,
      keep(matFromArray(2, 3, cv().CV_32F, matrix)),
      new (cv().Size)(CROP_WIDTH, CROP_HEIGHT),
      scale < 1 ? cv().INTER_AREA : cv().INTER_LINEAR,
      cv().BORDER_CONSTANT,
      new (cv().Scalar)(255, 255, 255, 255),
    );
    return (out.data as Uint8Array).slice();
  });
}

/** NumPy's softmax in float32, over the last axis of rows of `size`. */
function softmax(logits: Float32Array, size: number): Float32Array {
  const out = new Float32Array(logits.length);
  for (let start = 0; start < logits.length; start += size) {
    const row = logits.subarray(start, start + size);
    const max = Math.max(...row);
    const exp = Array.from(row, (v) => f(Math.exp(f(v - max))));
    let sum = 0;
    for (const e of exp) sum = f(sum + e);
    for (const [i, e] of exp.entries()) out[start + i] = f(e / sum);
  }
  return out;
}

/** A number in right-aligned digit slots, and its probability; null if the slots don't form one. */
export function decodeDigits(probabilities: Float32Array, slots: number, classes: number): [number | null, number] {
  const chosen: number[] = [];
  let probability = 1;
  for (let s = 0; s < slots; s++) {
    const row = probabilities.subarray(s * classes, s * classes + classes);
    let best = 0;
    for (let c = 1; c < classes; c++) if (row[c] > row[best]) best = c;
    chosen.push(best);
    probability = f(probability * row[best]);
  }
  const digits = chosen.filter((c) => c > 0).map((c) => c - 1);
  const leadingEmpty = digits.length ? chosen.findIndex((c) => c > 0) : chosen.length;
  if (!digits.length || digits.length !== chosen.length - leadingEmpty || digits[0] === 0) return [null, probability];
  return [Number(digits.join('')), probability];
}

export interface Reading {
  numerator: number | null;
  denominator: number | null;
  count: number | null;
  probabilityTimeSignature: number;
  probabilityCount: number;
}

export class NumberReader {
  constructor(private session: Session) {}

  async read(crops: Uint8Array[]): Promise<Reading[]> {
    if (!crops.length) return [];
    const data = new Float32Array(crops.length * CROP_WIDTH * CROP_HEIGHT);
    crops.forEach((crop, i) => {
      for (let j = 0; j < crop.length; j++) data[i * crop.length + j] = f(crop[j] / 255);
    });
    const outputs = await this.session.run({
      crops: { data, dims: [crops.length, 1, CROP_HEIGHT, CROP_WIDTH], type: 'float32' },
    });
    const [numerators, denominators, counts] = this.session.outputNames.map((name) => outputs[name]);
    const slotsOf = (t: (typeof outputs)[string]) => [t.dims[1], t.dims[2]];
    const [numeratorSlots, digitClasses] = slotsOf(numerators);
    const [countSlots] = slotsOf(counts);
    const denominatorClasses = denominators.dims[1];
    return crops.map((_, i) => {
      const n = (numerators.data as Float32Array).subarray(
        i * numeratorSlots * digitClasses,
        (i + 1) * numeratorSlots * digitClasses,
      );
      const d = softmax(
        (denominators.data as Float32Array).slice(i * denominatorClasses, (i + 1) * denominatorClasses),
        denominatorClasses,
      );
      const c = (counts.data as Float32Array).subarray(
        i * countSlots * digitClasses,
        (i + 1) * countSlots * digitClasses,
      );
      const [numerator, pNumerator] = decodeDigits(softmax(n.slice(), digitClasses), numeratorSlots, digitClasses);
      let best = 0;
      for (let k = 1; k < d.length; k++) if (d[k] > d[best]) best = k;
      const [count, pCount] = decodeDigits(softmax(c.slice(), digitClasses), countSlots, digitClasses);
      return {
        numerator,
        denominator: DENOMINATORS[best] || null,
        count,
        probabilityTimeSignature: pNumerator * d[best],
        probabilityCount: pCount,
      };
    });
  }
}

const BARLINE = /^(barline|doublebarline|bolddoublebarline|repeatStart|repeatEnd|repeatEndStart)$/;
const isBarline = (s: EncodedSymbol) => BARLINE.test(s.rhythm);
const isTimed = (s: EncodedSymbol) =>
  (s.rhythm.startsWith('note') || s.rhythm.startsWith('rest')) && !s.rhythm.includes('G');

/** The indices of the symbols of each measure, leaving out those before the first note or rest. */
function measuresOf(symbols: EncodedSymbol[]): number[][] {
  const measures: number[][] = [[]];
  for (const [i, symbol] of symbols.entries()) {
    if (isBarline(symbol)) {
      if (measures[measures.length - 1].some((j) => isTimed(symbols[j]))) measures.push([]);
    } else measures[measures.length - 1].push(i);
  }
  return measures.filter((m) => m.some((j) => isTimed(symbols[j])));
}

function symbolX(symbol: EncodedSymbol): number | null {
  const c = symbol.coordinates;
  if (c === null) return null;
  const values = Array.isArray(c) ? c : Array.from(c.data as ArrayLike<number>, Number);
  if (values.length < 2 || Number.isNaN(values[0])) return null;
  return values[0];
}

/** The first and last x at which most staff lines have ink. */
function staffExtent(gray: Image, lines: StaffLines): [number, number] {
  const binary = binarize(gray);
  const rows = [0, 1, 2, 3, 4].map((i) => pyRound(lines.top + i * lines.unit));
  const hasLines = new Uint8Array(gray.width);
  for (let x = 0; x < gray.width; x++) {
    let sum = 0;
    for (const r of rows) sum += binary[(r < 0 ? r + gray.height : r) * gray.width + x];
    hasLines[x] = sum >= 3 ? 1 : 0;
  }
  // Short gaps, such as where a symbol makes the image lighter, are ignored.
  const closed = withMats((keep) => {
    const src = keep(matFromArray(1, gray.width, cv().CV_8UC1, hasLines));
    const out = keep(mat());
    const kernel = keep(mat(1, Math.max(1, pyRound(lines.unit)), cv().CV_8UC1, [1, 0, 0, 0]));
    cv().morphologyEx(
      src,
      out,
      cv().MORPH_CLOSE,
      kernel,
      new (cv().Point)(-1, -1),
      1,
      cv().BORDER_CONSTANT,
      cv().morphologyDefaultBorderValue(),
    );
    return (out.data as Uint8Array).slice();
  });
  const xs = [...closed.keys()].filter((x) => closed[x]);
  return xs.length ? [xs[0], xs[xs.length - 1]] : [0, gray.width];
}

function intervalsOf(barlines: number[], lines: StaffLines, [start, end]: [number, number]): [number, number][] {
  // The first bar line may be the line at the start of the system.
  const bounds = barlines.filter((b) => start + 4 * lines.unit < b && b < end - 2 * lines.unit);
  const edges = [start, ...bounds, end];
  return edges
    .slice(0, -1)
    .map((a, i): [number, number] => [a, edges[i + 1]])
    .filter(([a, b]) => b - a > 2 * lines.unit);
}

const measureLength = (symbols: EncodedSymbol[], measure: number[]) =>
  sumFractions(measure.filter((i) => isTimed(symbols[i])).map((i) => symbols[i].getDuration().fraction));
const isMultirest = (rhythm: string) => rhythm.startsWith('rest_') && rhythm.endsWith('m');

/** The index of the longest rest, if the measure has only rests and that rest fills it. */
function fullMeasureRest(symbols: EncodedSymbol[], measure: number[], typical: Fraction | null): number | null {
  const timed = measure.filter((i) => isTimed(symbols[i]));
  if (!timed.length || !timed.every((i) => symbols[i].rhythm.startsWith('rest'))) return null;
  const multirests = timed.filter((i) => isMultirest(symbols[i].rhythm));
  if (multirests.length) return multirests[0];
  const longest = timed.reduce((a, b) =>
    symbols[b].getDuration().fraction.compare(symbols[a].getDuration().fraction) > 0 ? b : a,
  );
  const duration = symbols[longest].getDuration().fraction;
  if (duration.compare(new Fraction(1, 2)) >= 0 || (typical !== null && duration.compare(typical) >= 0)) return longest;
  return null;
}

/** The start of a measure after its clef, key and time signature. */
function contentStart(symbols: EncodedSymbol[], measure: number[], start: number, lines: StaffLines): number {
  const xs = measure
    .filter((i) => ['clef', 'keySignature', 'timeSignature'].some((p) => symbols[i].rhythm.startsWith(p)))
    .map((i) => symbolX(symbols[i]))
    .filter((x): x is number => x !== null && x > start);
  return xs.length ? Math.max(...xs) + 1.5 * lines.unit : start;
}

function startsWithBarline(symbols: EncodedSymbol[]): boolean {
  for (const s of symbols) {
    if (isTimed(s)) return false;
    if (isBarline(s)) return true;
  }
  return false;
}

/**
 * Adds the numerator to time signatures (timeSignature/4 becomes timeSignature3/4) and turns a rest with a number
 * above it into a multi-measure rest (rest_14m). The staff must be in the staff image's coordinates. Changes the
 * symbols in place, as homr does.
 */
export async function readNumbers(
  gray: Image,
  symbols: EncodedSymbol[],
  staff: Staff,
  reader: NumberReader,
): Promise<EncodedSymbol[]> {
  const lines = staffLines(staff, gray.height);
  const timeSignatures = symbols
    .filter((s) => s.rhythm.startsWith('timeSignature/'))
    .map((s) => [s, symbolX(s)] as const)
    .filter((pair): pair is readonly [EncodedSymbol, number] => pair[1] !== null);
  const readings = await reader.read(timeSignatures.map(([, x]) => cropAt(gray, x, lines)));
  timeSignatures.forEach(([symbol], k) => {
    const reading = readings[k];
    // Both numbers must be read; they win over the transformer's beat type.
    if (
      reading.numerator &&
      READ_DENOMINATORS.includes(reading.denominator ?? -1) &&
      reading.probabilityTimeSignature >= MIN_PROBABILITY
    )
      symbol.rhythm = `timeSignature${reading.numerator}/${reading.denominator}`;
  });
  if (staff.isGrandstaff) return symbols;

  const measures = measuresOf(symbols);
  const barlines = staff.symbols.filter((s) => s instanceof BarLine).map((s) => s.center[0]);
  const intervals = intervalsOf(
    [...barlines].sort((a, b) => a - b),
    lines,
    staffExtent(gray, lines),
  ).slice(startsWithBarline(symbols) ? 1 : 0);
  const matches = intervals.length === measures.length;
  const lengths = measures
    .filter((m) => m.filter((i) => isTimed(symbols[i])).length > 1)
    .map((m) => measureLength(symbols, m));
  const typical = lengths.length ? [...lengths].sort((a, b) => a.compare(b))[Math.floor(lengths.length / 2)] : null;
  const rests: [number, EncodedSymbol, [number, number] | null][] = [];
  const others = new Map<EncodedSymbol, number[]>();
  for (const [measureNo, measure] of measures.entries()) {
    const restIndex = fullMeasureRest(symbols, measure, typical);
    if (restIndex === null) continue;
    const rest = symbols[restIndex];
    let bounds: [number, number] | null = null;
    if (matches) bounds = intervals[measureNo];
    else {
      const x = symbolX(rest);
      if (x !== null) bounds = intervals.find(([a, b]) => a <= x && x <= b) ?? null;
    }
    if (bounds !== null) bounds = [contentStart(symbols, measure, bounds[0], lines), bounds[1]];
    rests.push([measureNo, rest, bounds]);
    others.set(
      rest,
      measure.filter(
        (i) => i !== restIndex && (symbols[i].rhythm.startsWith('rest') || symbols[i].rhythm.startsWith('chord')),
      ),
    );
  }
  // The attention of rests in a row is imprecise: if two point to the same measure, neither is reliable.
  const same = (a: [number, number] | null, b: [number, number] | null) =>
    a !== null && b !== null && a[0] === b[0] && a[1] === b[1];
  const readable = rests.filter(
    ([, , bounds]) => bounds !== null && (matches || rests.filter(([, , b]) => same(b, bounds)).length === 1),
  );
  // The number of a multirest is centred over the measure.
  const restReadings = await reader.read(readable.map(([, , b]) => cropAt(gray, (b![0] + b![1]) / 2, lines)));
  const numbers = new Map<EncodedSymbol, number | null>();
  readable.forEach(([, rest], k) => {
    if (restReadings[k].probabilityCount >= MIN_PROBABILITY) numbers.set(rest, restReadings[k].count);
  });
  const dropped = new Set<number>();
  for (const [, rest] of rests) {
    let number = numbers.get(rest) ?? null;
    if (number === null || number < 1) {
      // The transformer only tells that it's a multirest, not for how many measures.
      if (isMultirest(rest.rhythm)) number = 1;
      else continue;
    }
    // The measure's other rests were misread parts of the multirest.
    for (const i of others.get(rest)!) dropped.add(i);
    if (number === 1) {
      rest.rhythm = 'measureRest';
      rest.pitch = rest.lift = rest.articulation = rest.slur = nonote;
    } else rest.rhythm = `rest_${number}m`;
  }
  return symbols.filter((_, i) => !dropped.has(i));
}
