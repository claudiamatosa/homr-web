// Ported from homr (https://github.com/liebharc/homr), homr/staff_relations.py, AGPL-3.0 with homr's exception.
// Decides how neighbouring staffs relate: separate systems, the same system or a grand staff. A small CNN looks at
// the left margin of the two staffs, where braces, brackets and the bar line at the start of a system are. A second
// one decides whether two staffs in a row are pieces of one staff.
import { cv, mat, withMats } from './cv.ts';
import type { Image } from './image.ts';
import { type InputPredictions, MultiStaff, Staff, StaffPoint } from './model.ts';
import type { NdArray } from './ndarray.ts';
import { interp, linspace, polyfitLine } from './numpy.ts';
import type { Session } from './onnx.ts';
import { median, pyRound } from './python.ts';

const SEPARATE = 0;
const GRAND_STAFF = 2;
const SAME_STAFF = 1;
export const CLASSES = ['separate', 'same system', 'grand staff'];
/** Above this, the model is sure two staffs are in the same system. */
const CERTAIN_PROBABILITY = 0.9;
const PIXELS_PER_UNIT = 4;
const MARGIN_UNITS = 10;
const START_UNITS = 14;
const STAFF_ROWS = 16;
const OUTER_ROWS = 12;
const GAP_ROWS = 40;
const CROP_HEIGHT = 2 * (OUTER_ROWS + STAFF_ROWS) + GAP_ROWS;
const CROP_WIDTH = (MARGIN_UNITS + START_UNITS) * PIXELS_PER_UNIT;
const CHANNELS = 5;
const END_UNITS = 16;
const HORIZONTAL_END_WIDTH = END_UNITS * PIXELS_PER_UNIT;
const HORIZONTAL_GAP_WIDTH = 64;
const HORIZONTAL_CROP_WIDTH = 2 * HORIZONTAL_END_WIDTH + HORIZONTAL_GAP_WIDTH;
const HORIZONTAL_CROP_HEIGHT = 2 * OUTER_ROWS + STAFF_ROWS;

/** The page as channels in [0, 1], scaled to PIXELS_PER_UNIT: (height, width, 5). */
interface Page {
  width: number;
  height: number;
  data: Float32Array;
}

/** The y of a staff line at each x, constant beyond the ends of the staff. */
function lineAt(staff: Staff, line: number, xs: readonly number[]): number[] {
  const px = staff.grid.map((p) => p.x);
  const py = staff.grid.map((p) => p.y[line < 0 ? p.y.length + line : line]);
  return xs.map((x) => interp(x, px, py));
}

export function pageChannels(predictions: InputPredictions, unitSize: number): [Page, number] {
  const scale = Math.min(1, PIXELS_PER_UNIT / unitSize);
  const gray = predictions.preprocessed;
  const layer = (image: Image, f: (v: number) => number): Image => ({
    ...image,
    channels: 1,
    data: image.data.map((v) => Math.max(0, Math.min(255, f(v)))),
  });
  const layers = [
    layer(gray, (v) => 255 - v),
    layer(predictions.staff, (v) => (v * 255) & 0xff),
    layer(predictions.symbols, (v) => (v * 255) & 0xff),
    layer(predictions.stemsRest, (v) => (v * 255) & 0xff),
    layer(predictions.clefsKeys, (v) => (v * 255) & 0xff),
  ];
  const width = Math.max(1, pyRound(gray.width * scale));
  const height = Math.max(1, pyRound(gray.height * scale));
  const data = new Float32Array(width * height * CHANNELS);
  withMats((keep) => {
    for (const [c, image] of layers.entries()) {
      const src = keep(mat(image.height, image.width, cv().CV_8UC1));
      src.data.set(image.data);
      const out = keep(mat());
      cv().resize(src, out, new (cv().Size)(width, height), 0, 0, cv().INTER_AREA);
      const values = out.data as Uint8Array;
      for (let i = 0; i < values.length; i++) data[i * CHANNELS + c] = Math.fround(values[i] / 255);
    }
  });
  return [{ width, height, data }, scale];
}

/** cv2.remap of the five channels, linear, black outside: (channels, rows, columns). */
function remap(page: Page, mapX: Float32Array, mapY: Float32Array, rows: number, columns: number): Float32Array {
  const out = new Float32Array(CHANNELS * rows * columns);
  withMats((keep) => {
    const mx = keep(mat(rows, columns, cv().CV_32FC1));
    mx.data32F.set(mapX);
    const my = keep(mat(rows, columns, cv().CV_32FC1));
    my.data32F.set(mapY);
    // cv2.remap takes at most 4 channels: 0 to 3, then 4.
    for (const [from, count] of [
      [0, 4],
      [4, 1],
    ]) {
      const src = keep(mat(page.height, page.width, count === 4 ? cv().CV_32FC4 : cv().CV_32FC1));
      const s = src.data32F as Float32Array;
      for (let p = 0; p < page.width * page.height; p++)
        for (let k = 0; k < count; k++) s[p * count + k] = page.data[p * CHANNELS + from + k];
      const dst = keep(mat());
      cv().remap(src, dst, mx, my, cv().INTER_LINEAR, cv().BORDER_CONSTANT, new (cv().Scalar)(0, 0, 0, 0));
      const d = dst.data32F as Float32Array;
      for (let p = 0; p < rows * columns; p++)
        for (let k = 0; k < count; k++) out[(from + k) * rows * columns + p] = d[p * count + k];
    }
  });
  return out;
}

/** Rows that follow anchor ys: between two anchors, each row a share of the way, as homr's _rows. */
function rowsBetween(anchorRows: number[], anchorYs: number[][], height: number, columns: number): Float64Array {
  const rows = new Float64Array(height * columns);
  for (let i = 0; i < anchorRows.length - 1; i++) {
    const [start, end] = [anchorRows[i], anchorRows[i + 1]];
    for (let r = start; r < end; r++) {
      const share = (r - start) / (end - start);
      for (let c = 0; c < columns; c++)
        rows[r * columns + c] = anchorYs[i][c] + share * (anchorYs[i + 1][c] - anchorYs[i][c]);
    }
  }
  return rows;
}

const cumsum = (values: number[]) => values.map((_, i) => values.slice(0, i + 1).reduce((a, b) => a + b, 0));

function crop(page: Page, scale: number, xs: number[], rows: Float64Array, height: number): Float32Array {
  const columns = xs.length;
  const mapX = new Float32Array(height * columns);
  const mapY = new Float32Array(height * columns);
  for (let r = 0; r < height; r++)
    for (let c = 0; c < columns; c++) {
      mapX[r * columns + c] = xs[c] * scale;
      mapY[r * columns + c] = rows[r * columns + c] * scale;
    }
  return remap(page, mapX, mapY, height, columns);
}

/** The left margin and the start of two staffs, one above the other. */
export function pairCrop(page: Page, scale: number, upper: Staff, lower: Staff): Float32Array {
  const unit = (upper.averageUnitSize + lower.averageUnitSize) / 2;
  const left = Math.min(upper.minX, lower.minX);
  const xs = Array.from({ length: CROP_WIDTH }, (_, k) => left + (k / PIXELS_PER_UNIT - MARGIN_UNITS) * unit);
  const [upperTop, upperBottom] = [lineAt(upper, 0, xs), lineAt(upper, -1, xs)];
  const [lowerTop, lowerBottom] = [lineAt(lower, 0, xs), lineAt(lower, -1, xs)];
  const anchorRows = cumsum([0, OUTER_ROWS, STAFF_ROWS, GAP_ROWS, STAFF_ROWS, OUTER_ROWS]);
  const anchorYs = [
    upperTop.map((y) => y - 3 * unit),
    upperTop,
    upperBottom,
    lowerTop,
    lowerBottom,
    lowerBottom.map((y) => y + 3 * unit),
  ];
  return crop(page, scale, xs, rowsBetween(anchorRows, anchorYs, CROP_HEIGHT, CROP_WIDTH), CROP_HEIGHT);
}

const overlapsHorizontally = (upper: Staff, lower: Staff) =>
  Math.min(upper.maxX, lower.maxX) - Math.max(upper.minX, lower.minX) >
  0.3 * Math.min(upper.maxX - upper.minX, lower.maxX - lower.minX);

/** Each staff with the next staff below it, among those that overlap horizontally. */
export function verticalPairs(staffs: Staff[]): [number, number][] {
  const order = staffs.map((_, i) => i).sort((a, b) => staffs[a].minY - staffs[b].minY || a - b);
  const pairs: [number, number][] = [];
  for (const [position, i] of order.entries()) {
    const below = order
      .slice(position + 1)
      .filter((j) => overlapsHorizontally(staffs[i], staffs[j]) && staffs[j].minY > staffs[i].minY);
    if (below.length) pairs.push([i, below.reduce((best, j) => (staffs[j].minY < staffs[best].minY ? j : best))]);
  }
  return pairs;
}

const stack = (crops: Float32Array[], height: number, width: number): NdArray => {
  const data = new Float32Array(crops.length * CHANNELS * height * width);
  for (const [i, c] of crops.entries()) data.set(c, i * c.length);
  return { shape: [crops.length, CHANNELS, height, width], dtype: 'float32', data };
};

/** The vertical pairs of a page, with their crops. */
export function pageInputs(predictions: InputPredictions, staffs: Staff[]): [[number, number][], NdArray] {
  const pairs = verticalPairs(staffs);
  if (pairs.length === 0) return [pairs, stack([], CROP_HEIGHT, CROP_WIDTH)];
  const [page, scale] = pageChannels(predictions, median(staffs.map((s) => s.averageUnitSize)));
  return [
    pairs,
    stack(
      pairs.map(([i, j]) => pairCrop(page, scale, staffs[i], staffs[j])),
      CROP_HEIGHT,
      CROP_WIDTH,
    ),
  ];
}

export class StaffRelationModel {
  constructor(private session: Session) {}

  /** The probability of each class for each pair (pairs × classes): the softmax of the logits, in float32. */
  async predict(crops: NdArray, features: NdArray | null = null): Promise<NdArray> {
    const n = crops.shape[0];
    const classes = features === null ? CLASSES.length : 2;
    if (n === 0) return { shape: [0, classes], dtype: 'float32', data: new Float32Array(0) };
    const feeds: Parameters<Session['run']>[0] = {
      crop: { data: crops.data as Float32Array, dims: crops.shape, type: 'float32' },
    };
    if (features) feeds.features = { data: features.data as Float32Array, dims: features.shape, type: 'float32' };
    const { logits } = await this.session.run(feeds);
    const values = logits.data as Float32Array;
    const k = logits.dims[1];
    const out = new Float32Array(n * k);
    const f = Math.fround;
    for (let i = 0; i < n; i++) {
      const row = values.subarray(i * k, i * k + k);
      const max = Math.max(...row);
      const exp = Array.from(row, (v) => f(Math.exp(f(v - max))));
      let sum = 0;
      for (const e of exp) sum = f(sum + e);
      for (const [c, e] of exp.entries()) out[i * k + c] = f(e / sum);
    }
    return { shape: [n, k], dtype: 'float32', data: out };
  }
}

const row = (probabilities: NdArray, k: number) => {
  const c = probabilities.shape[1];
  return Array.from((probabilities.data as Float32Array).subarray(k * c, k * c + c));
};

/** The pairs which form grand staffs, each staff in at most one. */
function selectGrandStaffs(pairs: [number, number][], probabilities: NdArray): number[] {
  const candidates = pairs
    .map((_, k) => k)
    .filter((k) => {
      const p = row(probabilities, k);
      return p[GRAND_STAFF] === Math.max(...p) && p[SEPARATE] < 0.5;
    });
  const used = new Set<number>();
  const selected: number[] = [];
  for (const k of [...candidates].sort(
    (a, b) => row(probabilities, b)[GRAND_STAFF] - row(probabilities, a)[GRAND_STAFF],
  )) {
    if (used.has(pairs[k][0]) || used.has(pairs[k][1])) continue;
    used.add(pairs[k][0]);
    used.add(pairs[k][1]);
    selected.push(k);
  }
  return selected;
}

/** Staff.merge keeps the x positions both grids have; with none in common, the lower staff is resampled. */
function mergeGrandStaff(upper: Staff, lower: Staff): Staff {
  const xs = (s: Staff) => new Set(s.grid.map((p) => pyRound(p.x)));
  const lowerXs = xs(lower);
  const common = [...xs(upper)].filter((x) => lowerXs.has(x));
  if (common.length >= 2) return upper.merge(lower);
  const points = upper.grid.filter((p) => lower.minX <= p.x && p.x <= lower.maxX);
  if (points.length === 0) return upper;
  const x = points.map((p) => p.x);
  const lines = lower.grid[0].y.map((_, line) => lineAt(lower, line, x));
  const resampled = new Staff(
    points.map(
      (p, k) =>
        new StaffPoint(
          p.x,
          lines.map((l) => l[k]),
          p.angle,
        ),
    ),
  );
  resampled.symbols = lower.symbols;
  const cut = new Staff(points);
  cut.symbols = upper.symbols;
  return cut.merge(resampled);
}

/**
 * Joins the staffs of a pair into one system unless the model sees them as separate, and merges the pairs it sees as
 * grand staffs. A system of several staffs is certain if the model is sure all its pairs belong together.
 */
export function groupStaffs(staffs: Staff[], pairs: [number, number][], probabilities: NdArray): MultiStaff[] {
  const systemOf = staffs.map((_, i) => i);
  const find = (i: number) => {
    while (systemOf[i] !== i) i = systemOf[i];
    return i;
  };
  pairs.forEach(([i, j], k) => {
    if (row(probabilities, k)[SEPARATE] < 0.5) systemOf[find(j)] = find(i);
  });
  const grandStaffs = new Map(selectGrandStaffs(pairs, probabilities).map((k) => pairs[k]));
  const lowerStaffs = new Set(grandStaffs.values());
  const systems = new Map<number, Staff[]>();
  staffs.forEach((staff, i) => {
    if (lowerStaffs.has(i)) return;
    const merged = grandStaffs.has(i) ? mergeGrandStaff(staff, staffs[grandStaffs.get(i)!]) : staff;
    const root = find(i);
    if (!systems.has(root)) systems.set(root, []);
    systems.get(root)!.push(merged);
  });
  const uncertain = new Set(
    pairs
      .filter(([i, j], k) => find(i) === find(j) && row(probabilities, k)[SEPARATE] > 1 - CERTAIN_PROBABILITY)
      .map(([i]) => find(i)),
  );
  return [...systems.entries()]
    .map(([root, system]) => new MultiStaff(system, [], system.length > 1 && !uncertain.has(root)))
    .sort((a, b) => a.staffs[0].minY - b.staffs[0].minY);
}

/** The y of the centre line at x, extrapolated beyond the ends along the slope of its last 20 units. */
function centerAt(staff: Staff, x: number): number {
  const xs = staff.grid.map((p) => p.x);
  const ys = staff.grid.map((p) => (p.y[0] + p.y[p.y.length - 1]) / 2);
  const last = xs.length - 1;
  if ((xs[0] <= x && x <= xs[last]) || xs.length < 2) return interp(x, xs, ys);
  const reach = 20 * staff.averageUnitSize;
  let near = xs.map((v) => (x > xs[last] ? v >= xs[last] - reach : v <= xs[0] + reach));
  if (near.filter(Boolean).length < 2) near = xs.map((_, i) => (x > xs[last] ? i >= xs.length - 2 : i < 2));
  const [slope, intercept] = polyfitLine(
    xs.filter((_, i) => near[i]),
    ys.filter((_, i) => near[i]),
  );
  return slope * x + intercept;
}

/** The vertical offset of the right staff, both extrapolated to the middle of the gap. */
function offset(left: Staff, right: Staff): number {
  const middle = (left.maxX + right.minX) / 2;
  return centerAt(right, middle) - centerAt(left, middle);
}

function isSameRow(left: Staff, right: Staff): boolean {
  if (right.minX <= left.minX || right.maxX <= left.maxX) return false;
  return Math.abs(offset(left, right)) < 4 * ((left.averageUnitSize + right.averageUnitSize) / 2);
}

/** Each staff with the closest staff right of it in the same row. */
export function horizontalPairs(staffs: Staff[]): [number, number][] {
  const pairs: [number, number][] = [];
  staffs.forEach((left, i) => {
    const right = staffs.map((_, j) => j).filter((j) => j !== i && isSameRow(left, staffs[j]));
    if (right.length) pairs.push([i, right.reduce((best, j) => (staffs[j].minX < staffs[best].minX ? j : best))]);
  });
  return pairs;
}

/** The end of the left staff, the gap and the start of the right staff, the rows blending between them. */
function horizontalCrop(page: Page, scale: number, left: Staff, right: Staff): Float32Array {
  const unit = (left.averageUnitSize + right.averageUnitSize) / 2;
  const share = Array.from({ length: HORIZONTAL_END_WIDTH }, (_, i) => i / HORIZONTAL_END_WIDTH);
  const xs = [
    ...share.map((s) => left.maxX + (s - 1) * END_UNITS * unit),
    ...linspace(left.maxX, right.minX, HORIZONTAL_GAP_WIDTH),
    ...share.map((s) => right.minX + s * END_UNITS * unit),
  ];
  const blend = [
    ...new Array(HORIZONTAL_END_WIDTH).fill(0),
    ...linspace(0, 1, HORIZONTAL_GAP_WIDTH),
    ...new Array(HORIZONTAL_END_WIDTH).fill(1),
  ];
  const mix = (a: number[], b: number[]) => a.map((v, i) => (1 - blend[i]) * v + blend[i] * b[i]);
  const tops = mix(lineAt(left, 0, xs), lineAt(right, 0, xs));
  const bottoms = mix(lineAt(left, -1, xs), lineAt(right, -1, xs));
  const anchorRows = cumsum([0, OUTER_ROWS, STAFF_ROWS, OUTER_ROWS]);
  const anchorYs = [tops.map((y) => y - 3 * unit), tops, bottoms, bottoms.map((y) => y + 3 * unit)];
  return crop(
    page,
    scale,
    xs,
    rowsBetween(anchorRows, anchorYs, HORIZONTAL_CROP_HEIGHT, xs.length),
    HORIZONTAL_CROP_HEIGHT,
  );
}

function horizontalPairFeatures(left: Staff, right: Staff): number[] {
  const unit = (left.averageUnitSize + right.averageUnitSize) / 2;
  return [
    offset(left, right) / unit,
    (right.minX - left.maxX) / unit / 10,
    Math.log(left.averageUnitSize / right.averageUnitSize),
    (left.maxX - left.minX) / unit / 100,
    (right.maxX - right.minX) / unit / 100,
  ].map(Math.fround);
}

/** One staff from two pieces in a row; where they overlap, the left one. */
function joinPieces(left: Staff, right: Staff): Staff {
  const joined = new Staff([...left.grid, ...right.grid.filter((p) => p.x > left.maxX)]);
  joined.symbols = [...left.symbols, ...right.symbols];
  return joined;
}

function joinStaffPieces(staffs: Staff[], pairs: [number, number][], probabilities: NdArray): Staff[] {
  const rightOf = new Map(pairs.filter((_, k) => row(probabilities, k)[SAME_STAFF] > 0.5));
  const used = new Set<number>();
  const result: Staff[] = [];
  for (const i of staffs.map((_, k) => k).sort((a, b) => staffs[a].minX - staffs[b].minX || a - b)) {
    if (used.has(i)) continue;
    used.add(i);
    let staff = staffs[i];
    let j = i;
    while (rightOf.get(j) !== undefined && !used.has(rightOf.get(j)!)) {
      j = rightOf.get(j)!;
      used.add(j);
      staff = joinPieces(staff, staffs[j]);
    }
    result.push(staff);
  }
  return result.sort((a, b) => a.minY - b.minY);
}

/** Joins staffs which the second model sees as pieces of one staff. */
export async function joinPiecesWithModel(
  predictions: InputPredictions,
  staffs: Staff[],
  model: StaffRelationModel,
): Promise<Staff[]> {
  const pairs = horizontalPairs(staffs);
  if (pairs.length === 0) return staffs;
  const [page, scale] = pageChannels(predictions, median(staffs.map((s) => s.averageUnitSize)));
  const crops = stack(
    pairs.map(([i, j]) => horizontalCrop(page, scale, staffs[i], staffs[j])),
    HORIZONTAL_CROP_HEIGHT,
    HORIZONTAL_CROP_WIDTH,
  );
  const features: NdArray = {
    shape: [pairs.length, 5],
    dtype: 'float32',
    data: Float32Array.from(pairs.flatMap(([i, j]) => horizontalPairFeatures(staffs[i], staffs[j]))),
  };
  return joinStaffPieces(staffs, pairs, await model.predict(crops, features));
}
