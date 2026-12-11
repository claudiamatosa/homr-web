/**
 * Python's and NumPy's rules for numbers and sorting, where they differ from JavaScript's, so that the port
 * computes exactly what homr computes.
 */

/** Python's round(): halves go to the even neighbour. With digits, rounds the scaled value the same way. */
export function pyRound(x: number, digits = 0): number {
  if (digits) {
    // Python rounds the exact binary value, as toFixed does, but sends exact halves to the even neighbour.
    // The value's full decimal expansion shows whether it is exactly half way.
    const [whole, fraction = ''] = Math.abs(x)
      .toFixed(Math.min(100, digits + 60))
      .split('.');
    if (!/^50*$/.test(fraction.slice(digits))) return Number(x.toFixed(digits));
    const kept = fraction.slice(0, digits);
    const truncated = Number(`${whole}.${kept}`);
    const odd = Number(kept.at(-1)) % 2 === 1;
    return Math.sign(x) * (odd ? truncated + 10 ** -digits : truncated);
  }
  const floor = Math.floor(x);
  const rest = x - floor;
  if (rest > 0.5) return floor + 1;
  if (rest < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Python's a // b: towards minus infinity. */
export const floorDiv = (a: number, b: number) => Math.floor(a / b);

/** Python's int(x) for a float: towards zero. */
export const pyInt = (x: number) => Math.trunc(x);

/** NumPy's median: the middle value, or the mean of the two middle values. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** NumPy's sum of float64 values: pairwise, in blocks of eight, as numpy's pairwise_sum adds them. */
export function npSum(values: ArrayLike<number>, from = 0, n = values.length - from): number {
  if (n < 8) {
    let result = 0;
    for (let i = from; i < from + n; i++) result += values[i];
    return result;
  }
  if (n <= 128) {
    const r = [0, 1, 2, 3, 4, 5, 6, 7].map((j) => values[from + j]);
    let i = 8;
    for (; i < n - (n % 8); i += 8) for (let j = 0; j < 8; j++) r[j] += values[from + i + j];
    let result = r[0] + r[1] + (r[2] + r[3]) + (r[4] + r[5] + (r[6] + r[7]));
    for (; i < n; i++) result += values[from + i];
    return result;
  }
  let half = Math.floor(n / 2);
  half -= half % 8;
  return npSum(values, from, half) + npSum(values, from + half, n - half);
}

/** NumPy's mean: its pairwise sum, divided by the count. */
export const mean = (values: ArrayLike<number>) => npSum(values) / values.length;

/** NumPy's std: the square root of the mean squared distance from the mean, each sum pairwise. */
export function std(values: ArrayLike<number>): number {
  const m = mean(values);
  const squares = Array.from(values, (v) => (v - m) * (v - m));
  return Math.sqrt(npSum(squares) / values.length);
}

/** The indices that sort the values, keeping equal values in their order. */
export const stableArgsort = (values: readonly number[]) =>
  values.map((_, i) => i).sort((a, b) => values[a] - values[b] || a - b);
