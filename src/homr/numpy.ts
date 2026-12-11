/** NumPy functions homr uses, computed as NumPy computes them. */

/** np.interp: piecewise linear, constant beyond the ends, as numpy's arr_interp. */
export function interp(x: number, xp: readonly number[], fp: readonly number[]): number {
  const n = xp.length;
  if (x < xp[0]) return fp[0];
  if (x > xp[n - 1]) return fp[n - 1];
  // The last j with xp[j] <= x.
  let low = 0;
  let high = n;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (xp[middle] <= x) low = middle + 1;
    else high = middle;
  }
  const j = low - 1;
  if (j === n - 1) return fp[j];
  if (xp[j] === x) return fp[j];
  const slope = (fp[j + 1] - fp[j]) / (xp[j + 1] - xp[j]);
  const result = slope * (x - xp[j]) + fp[j];
  return Number.isNaN(result) ? slope * (x - xp[j + 1]) + fp[j + 1] : result;
}

/** np.linspace(start, stop, n): steps from the start, the last value exactly the stop. */
export function linspace(start: number, stop: number, n: number): number[] {
  if (n === 1) return [start];
  const step = (stop - start) / (n - 1);
  const out = Array.from({ length: n }, (_, i) => i * step + start);
  out[n - 1] = stop;
  return out;
}

/** np.polyfit(x, y, 1): the least squares line, [slope, intercept]. NumPy solves it by SVD; this by the normal
 * equations on the same scaled columns, which differs only in the last bits. */
export function polyfitLine(x: readonly number[], y: readonly number[]): [number, number] {
  const n = x.length;
  const sx = Math.sqrt(x.reduce((s, v) => s + v * v, 0));
  const s1 = Math.sqrt(n);
  const a = x.map((v) => v / sx);
  const b = 1 / s1;
  const aa = a.reduce((s, v) => s + v * v, 0);
  const ab = a.reduce((s, v) => s + v * b, 0);
  const bb = n * b * b;
  const ay = a.reduce((s, v, i) => s + v * y[i], 0);
  const by = y.reduce((s, v) => s + v * b, 0);
  const det = aa * bb - ab * ab;
  const c0 = (ay * bb - ab * by) / det;
  const c1 = (aa * by - ab * ay) / det;
  return [c0 / sx, c1 / s1];
}
