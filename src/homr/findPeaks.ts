// Ported from homr (https://github.com/liebharc/homr), homr/find_peaks.py, AGPL-3.0 with homr's exception.
// Peaks of a 1D signal, without SciPy.

export function findPeaks(
  values: readonly number[],
  {
    height = null,
    distance = null,
    prominence = null,
  }: { height?: number | null; distance?: number | null; prominence?: number | null } = {},
): number[] {
  if (values.length < 3) return [];
  let peaks: number[] = [];
  let i = 1;
  while (i < values.length - 1) {
    if (values[i] > values[i - 1]) {
      // The end of a plateau.
      let j = i;
      while (j < values.length - 1 && values[j] === values[j + 1]) j++;
      // A plateau that ends with a descent is a peak, at its middle.
      if (j < values.length - 1 && values[j] > values[j + 1]) peaks.push(Math.floor((i + j) / 2));
      i = j + 1;
    } else if (values[i] === values[i - 1]) {
      let j = i;
      while (j < values.length - 1 && values[j] === values[j + 1]) j++;
      if (j < values.length - 1 && values[j] > values[j + 1]) peaks.push(Math.floor((i + j) / 2));
      i = j + 1;
    } else i++;
  }
  if (peaks.length === 0) return [];
  if (height !== null) peaks = peaks.filter((p) => values[p] >= height);
  if (peaks.length === 0) return [];
  if (prominence !== null) {
    peaks = peaks.filter((peak) => {
      // The lowest point on each side before something higher.
      let leftMin = values[peak];
      for (let k = peak - 1; k >= 0; k--) {
        if (values[k] > values[peak]) break;
        leftMin = Math.min(leftMin, values[k]);
      }
      let rightMin = values[peak];
      for (let k = peak + 1; k < values.length; k++) {
        if (values[k] > values[peak]) break;
        rightMin = Math.min(rightMin, values[k]);
      }
      return values[peak] - Math.max(leftMin, rightMin) >= prominence;
    });
  }
  if (peaks.length === 0) return [];
  if (distance !== null && peaks.length > 1) {
    // Highest first, keeping a peak only if it is far enough from those kept. NumPy's argsort is not stable; with
    // equal heights, homr's order is that of a stable sort, reversed.
    const order = peaks
      .map((_, k) => k)
      .sort((a, b) => values[peaks[a]] - values[peaks[b]] || a - b)
      .reverse();
    const keep: number[] = [];
    for (const k of order) {
      const peak = peaks[k];
      if (keep.every((kept) => Math.abs(kept - peak) >= distance)) keep.push(peak);
    }
    peaks = keep.sort((a, b) => a - b);
  }
  return peaks;
}
