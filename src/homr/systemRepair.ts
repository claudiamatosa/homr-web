// Ported from homr (https://github.com/liebharc/homr), homr/system_repair.py, AGPL-3.0 with homr's exception.
// Repairs the grouping of staffs into systems before the transcription.
import * as constants from './constants.ts';
import { MultiStaff, type Staff } from './model.ts';
import { median, pyRound } from './python.ts';

type Layout = boolean[];
const key = (layout: Layout) => layout.map((b) => (b ? 'T' : 'F')).join('');
const fromKey = (k: string): Layout => [...k].map((c) => c === 'T');

const flatten = (staffs: MultiStaff[]) => staffs.flatMap((row) => row.staffs);
/** The layout of a system: is_grandstaff of each staff. */
export const layoutOf = (row: MultiStaff): Layout => row.staffs.map((s) => s.isGrandstaff);
const isUniform = (staffs: MultiStaff[]) => new Set(staffs.map((r) => key(layoutOf(r)))).size === 1;

/** Python's Counter, counting layouts in the order they are first seen. */
class Counter {
  counts = new Map<string, number>();
  add(layout: Layout, n = 1) {
    this.counts.set(key(layout), (this.counts.get(key(layout)) ?? 0) + n);
  }
  get(layout: Layout) {
    return this.counts.get(key(layout)) ?? 0;
  }
  /** most_common: by count, first seen first among equals. */
  mostCommon(): [string, number][] {
    return [...this.counts.entries()].sort((a, b) => b[1] - a[1]);
  }
}

/** The most common layout, null if there is none or two are equally common. */
function mostCommon(layouts: Counter): Layout | null {
  const [first, second] = layouts.mostCommon();
  if (!first) return null;
  if (second && second[1] === first[1]) return null;
  return fromKey(first[0]);
}

const pairwise = <T>(items: T[]): [T, T][] => items.slice(1).map((b, i) => [items[i], b]);

/** The gap between two staffs where both have points; null if there is no such x. */
function verticalGap(upper: Staff, lower: Staff): number | null {
  const upperPoints = new Map(upper.grid.map((p) => [pyRound(p.x), p]));
  const gaps = lower.grid
    .filter((p) => upperPoints.has(pyRound(p.x)))
    .map((p) => {
      const u = upperPoints.get(pyRound(p.x))!;
      return p.y[0] - u.y[u.y.length - 1];
    });
  return gaps.length ? median(gaps) : null;
}

/** Pairs of neighbouring single staffs which can form a grand staff (see homr's docstring). */
function possibleGrandstaffs(staffs: MultiStaff[], strict: boolean, guessLoneStaffs = true): Set<string> {
  const flat = flatten(staffs);
  const systemOf = new Map(staffs.flatMap((row, i) => row.staffs.map((s) => [s, i] as const)));
  const lines = constants.numberOfLinesOnAStaff;
  const grandGaps = flat
    .filter((s) => s.isGrandstaff)
    .flatMap((s) => s.grid.filter((p) => p.y.length === 2 * lines))
    .map((p) => ((p.y[lines] - p.y[lines - 1]) * (lines - 1)) / (p.y[lines - 1] - p.y[0]));
  const maxGap = grandGaps.length ? 1.5 * median(grandGaps) : Infinity;
  const pairs = pairwise(flat);
  const measured = pairs.map(([u, l]) => verticalGap(u, l));
  // Without overlap, the distance of the bounding boxes is good enough to compare.
  const gaps = measured.map((gap, i) => (gap === null ? pairs[i][1].minY - pairs[i][0].maxY : gap));
  const result = new Set<string>();
  pairs.forEach(([upper, lower], i) => {
    const gap = measured[i];
    const unit = Math.min(upper.averageUnitSize, lower.averageUnitSize);
    if (upper.isGrandstaff || lower.isGrandstaff || gap === null || gap > maxGap * unit) return;
    const neighbours = [i - 1, i + 1]
      .filter((j) => j >= 0 && j < gaps.length && !flat[j].isGrandstaff && !flat[j + 1].isGrandstaff)
      .map((j) => gaps[j]);
    const connected = systemOf.get(upper) === systemOf.get(lower);
    const lone = [upper, lower].every((s) => staffs[systemOf.get(s)!].staffs.length === 1);
    const guess = !strict && (guessLoneStaffs || !lone);
    if (guess || connected || neighbours.every((n) => gap < 0.8 * n)) result.add(pairKey(upper, lower));
  });
  return result;
}

const identities = new WeakMap<Staff, number>();
let nextIdentity = 0;
/** Python's id(): the same object, the same number. */
const id = (staff: Staff) => {
  if (!identities.has(staff)) identities.set(staff, nextIdentity++);
  return identities.get(staff)!;
};
const pairKey = (a: Staff, b: Staff) => `${id(a)},${id(b)}`;

/** Fits the staffs to the layout; two single staffs in grandstaffs can form a grand staff whose brace was missed. */
function fitToLayout(staffs: Staff[], layout: Layout, grandstaffs: Set<string>): Staff[] | null {
  const result: Staff[] = [];
  let i = 0;
  for (const isGrandstaff of layout) {
    if (i < staffs.length && staffs[i].isGrandstaff === isGrandstaff) {
      result.push(staffs[i]);
      i++;
    } else if (
      isGrandstaff &&
      i + 1 < staffs.length &&
      !staffs[i].isGrandstaff &&
      !staffs[i + 1].isGrandstaff &&
      grandstaffs.has(pairKey(staffs[i], staffs[i + 1]))
    ) {
      result.push(staffs[i].merge(staffs[i + 1]));
      i += 2;
    } else return null;
  }
  return i === staffs.length ? result : null;
}

function fitNeighbours(
  staffs: MultiStaff[],
  start: number,
  layout: Layout,
  grandstaffs: Set<string>,
): [Staff[], number] | null {
  for (let end = start + 1; end <= staffs.length; end++) {
    const group = flatten(staffs.slice(start, end));
    if (group.length > 2 * layout.length) return null;
    // Without a grand staff, nothing tells which single staffs belong together.
    if (!layout.some(Boolean) && group.length === end - start && end - start > 1) continue;
    const fitted = fitToLayout(group, layout, grandstaffs);
    if (fitted !== null) return [fitted, end];
  }
  return null;
}

function repairSystemsTo(staffs: MultiStaff[], layout: Layout, strict = false, guessLoneStaffs = true): MultiStaff[] {
  const grandstaffs = possibleGrandstaffs(staffs, strict, guessLoneStaffs);
  const result: MultiStaff[] = [];
  let i = 0;
  while (i < staffs.length) {
    const rowLayout = key(layoutOf(staffs[i]));
    if (rowLayout === key(layout)) {
      result.push(staffs[i]);
      i++;
      continue;
    }
    const row = staffs[i].staffs;
    const repeats = Math.floor(row.length / layout.length);
    if (repeats > 1 && rowLayout === key(layout).repeat(repeats) && !staffs[i].certain) {
      for (let k = 0; k < row.length; k += layout.length)
        result.push(new MultiStaff(row.slice(k, k + layout.length), []));
      i++;
      continue;
    }
    const fit = fitNeighbours(staffs, i, layout, grandstaffs);
    if (fit === null) {
      result.push(staffs[i]);
      i++;
    } else {
      result.push(new MultiStaff(fit[0], []));
      i = fit[1];
    }
  }
  return result;
}

/** The staves in systems with the layout after the repair; systems that contradict the detection count half. */
function repairScore(staffs: MultiStaff[], layout: Layout): number {
  const systemOf = new Map(staffs.flatMap((row) => row.staffs.map((s) => [s, row] as const)));
  let score = 0;
  for (const row of repairSystemsTo(staffs, layout, true)) {
    if (key(layoutOf(row)) !== key(layout)) continue;
    const contradicts = row.staffs.some((staff) => {
      const source = systemOf.get(staff);
      return source === undefined || !source.staffs.every((s) => row.staffs.includes(s));
    });
    score += (row.staffs.length + layout.filter(Boolean).length) * (contradicts ? 0.5 : 1);
  }
  return score;
}

/** Layouts of systems and neighbour systems which mix single and grand staffs. */
function mixedLayouts(staffs: MultiStaff[]): Counter {
  const mixed = new Counter();
  for (const row of staffs) if (new Set(layoutOf(row)).size > 1) mixed.add(layoutOf(row));
  for (const [upper, lower] of pairwise(staffs)) {
    const pair = [...layoutOf(upper), ...layoutOf(lower)];
    if (key(pair) === 'FT' || key(pair) === 'TF') mixed.add(pair);
  }
  return mixed;
}

function isShownByMixedSystems(staffs: MultiStaff[], layout: Layout): boolean {
  const mixed = mixedLayouts(staffs);
  const common = mostCommon(mixed);
  return common !== null && key(common) === key(layout) && mixed.get(layout) > 1;
}

/** Python's order of tuples of booleans: item by item, False first, a shorter prefix first. */
const compareLayouts = (a: string, b: string) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] === 'F' ? -1 : 1;
  return a.length - b.length;
};

/** The layout most systems share (see homr's docstring). */
function commonLayout(staffs: MultiStaff[]): Layout | null {
  const mixed = mixedLayouts(staffs);
  const layout = mostCommon(mixed);
  if (layout !== null && mixed.get(layout) > 1) return layout;
  const counts = new Counter();
  for (const row of staffs) counts.add(layoutOf(row));
  const candidates = [...new Set([...counts.counts.keys(), ...mixed.counts.keys()])]
    .sort(compareLayouts)
    .map(fromKey)
    .filter((l) => !(l.length > 1 && l.every(Boolean) && counts.get(l) < 2));
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestScore: [number, number] = [repairScore(staffs, best), counts.get(best)];
  for (const candidate of candidates.slice(1)) {
    const score: [number, number] = [repairScore(staffs, candidate), counts.get(candidate)];
    if (score[0] > bestScore[0] || (score[0] === bestScore[0] && score[1] > bestScore[1])) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

/** On a page of grand staffs, a single staff below the last system is most likely falsely detected. */
function dropSingleStaffAtEnd(staffs: MultiStaff[], layout: Layout): MultiStaff[] {
  const single = staffs.filter((row) => key(layoutOf(row)) === 'F');
  const onlyGrandstaffs = !layout.includes(false);
  if (!onlyGrandstaffs || single.length !== 1 || single[0] !== staffs[staffs.length - 1] || staffs.length < 3)
    return staffs;
  return staffs.slice(0, -1);
}

/** The shortest repeating layout of single and grand staffs, with up to a period of other staffs at each edge. */
function findPeriodicCore(flat: Staff[]): [number, number, number] | null {
  const layout = flat.map((s) => s.isGrandstaff);
  const n = layout.length;
  let best: [number, number, number, number] | null = null;
  for (let period = 1; period <= Math.floor(n / 2); period++)
    for (let front = 0; front <= period; front++)
      for (let back = 0; back <= period; back++) {
        const core = layout.slice(front, n - back);
        if (core.length < 2 * period || core.length % period !== 0) continue;
        const rows: string[] = [];
        for (let i = 0; i < core.length; i += period) rows.push(key(core.slice(i, i + period)));
        if (!rows.every((r) => r === rows[0])) continue;
        const candidate: [number, number, number, number] = [front + back, period, front, back];
        if (best === null || candidate[0] < best[0] || (candidate[0] === best[0] && candidate[1] < best[1]))
          best = candidate;
      }
  return best === null ? null : [best[1], best[2], best[3]];
}

/** Groups the staffs by a repeating pattern of single and grand staffs. */
function regroupByPattern(staffs: MultiStaff[]): MultiStaff[] | null {
  const flat = flatten(staffs);
  const core = findPeriodicCore(flat);
  if (core === null) return null;
  const [period, front, back] = core;
  const end = flat.length - back;
  const pattern = new Set(flat.slice(front, front + period).map((s) => s.isGrandstaff));
  const trimmed = front > 0 || back > 0;
  const nothingGrouped = staffs.every((row) => row.staffs.length === 1);
  if (pattern.size !== 2 || (trimmed && !nothingGrouped)) return null;
  const result = flat.slice(0, front).map((s) => new MultiStaff([s], []));
  for (let i = front; i < end; i += period) result.push(new MultiStaff(flat.slice(i, i + period), []));
  result.push(...flat.slice(end).map((s) => new MultiStaff([s], [])));
  return result;
}

/** Merges or splits grand staffs so that the row has the layout; null if that isn't possible. */
function convertToLayout(row: MultiStaff, layout: Layout): MultiStaff | null {
  if (key(layoutOf(row)) === key(layout)) return row;
  const singles: Staff[] = [];
  for (const staff of row.staffs) {
    const parts = staff.isGrandstaff ? staff.split() : [staff];
    if (parts === null) return null;
    singles.push(...parts);
  }
  let next = 0;
  const staffs: Staff[] = [];
  for (const isGrandstaff of layout) {
    let staff = singles[next++];
    if (staff === undefined) throw new Error('StopIteration');
    if (isGrandstaff) {
      const lower = singles[next++];
      if (lower === undefined) throw new Error('StopIteration');
      if (verticalGap(staff, lower) === null) return null;
      staff = staff.merge(lower);
    }
    staffs.push(staff);
  }
  return new MultiStaff(staffs, row.connections, row.certain);
}

/** If every system has the same number of staffs, converts those with a missed or wrong brace to the common layout. */
function unifyGrandStaffs(staffs: MultiStaff[]): MultiStaff[] {
  const perSystem = new Set(staffs.map((row) => row.staffs.reduce((n, s) => n + (s.isGrandstaff ? 2 : 1), 0)));
  if (perSystem.size !== 1) return staffs;
  const counts = new Counter();
  for (const row of staffs) counts.add(layoutOf(row));
  const layout = mostCommon(counts);
  if (layout === null) return staffs;
  const result: MultiStaff[] = [];
  for (const row of staffs) {
    const converted = convertToLayout(row, layout);
    if (converted === null) return staffs;
    result.push(converted);
  }
  return result;
}

/** Repairs the grouping of staffs into systems towards the layout most systems share. */
export function repairSystems(input: MultiStaff[]): MultiStaff[] {
  const staffs = unifyGrandStaffs(input);
  if (isUniform(staffs) && staffs[0].staffs.length > 1) return staffs;
  const layout = commonLayout(staffs);
  let repaired: MultiStaff[];
  if (layout === null) repaired = staffs;
  else repaired = repairSystemsTo(staffs, layout, false, isShownByMixedSystems(staffs, layout));
  if (!isUniform(repaired) && !staffs.some((row) => row.certain)) {
    const regrouped = regroupByPattern(staffs);
    if (regrouped !== null) return regrouped;
  }
  return layout === null ? repaired : dropSingleStaffAtEnd(repaired, layout);
}
