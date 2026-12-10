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

/** NumPy's mean. */
export const mean = (values: readonly number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** The indices that sort the values, keeping equal values in their order. */
export const stableArgsort = (values: readonly number[]) =>
  values.map((_, i) => i).sort((a, b) => values[a] - values[b] || a - b);
