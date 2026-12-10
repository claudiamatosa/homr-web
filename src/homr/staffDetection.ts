// Ported from homr (https://github.com/liebharc/homr), homr/staff_detection.py, AGPL-3.0 with homr's exception.
import { contourOf, createRotatedBoundingBox, type RotatedBoundingBox } from './boundingBoxes.ts';
import { cv, mat, withMats } from './cv.ts';
import { fromMat, type Image, toMat } from './image.ts';

/** Thickens lines with a small ellipse, and makes the mask 0 and 1 again. */
export function makeLinesStronger(image: Image, kernelSize: [number, number]): Image {
  return withMats((keep) => {
    const kernel = keep(cv().getStructuringElement(cv().MORPH_ELLIPSE, new (cv().Size)(kernelSize[0], kernelSize[1])));
    const dilated = keep(mat());
    cv().dilate(
      keep(toMat(image)),
      dilated,
      kernel,
      new (cv().Point)(-1, -1),
      1,
      cv().BORDER_CONSTANT,
      cv().morphologyDefaultBorderValue(),
    );
    const out = keep(mat());
    cv().threshold(dilated, out, 0.1, 1, cv().THRESH_BINARY);
    return fromMat(out);
  });
}

/**
 * Splits wide fragments, which are often curved and get filtered later, into parts that follow the curve better.
 */
export function breakWideFragments(fragments: RotatedBoundingBox[], limit = 100): RotatedBoundingBox[] {
  const result: RotatedBoundingBox[] = [];
  const point = (contour: Int32Array, i: number): [number, number] => [contour[i * 2], contour[i * 2 + 1]];
  for (const fragment of fragments) {
    let remaining = fragment;
    while (remaining.size[0] > limit) {
      const data = remaining.contours!.data as Int32Array;
      const points = Array.from({ length: data.length / 2 }, (_, i) => point(data, i));
      const minX = Math.min(...points.map(([x]) => x));
      const byX = (a: [number, number], b: [number, number]) => a[0] - b[0];
      const left = points.filter(([x]) => x < minX + limit).sort(byX);
      const right = points.filter(([x]) => x >= minX + limit).sort(byX);
      if (left.length === 0 || right.length === 0) break;
      // The parts stay connected: each gets the other's nearest point. As homr does, the right part gets its own
      // first point again, which the left part has just taken.
      left.push(right[0]);
      right.push(left[left.length - 1]);
      result.push(createRotatedBoundingBox(contourOf(Int32Array.from(left.flat())), remaining.debugId));
      remaining = createRotatedBoundingBox(contourOf(Int32Array.from(right.flat())), remaining.debugId);
    }
    result.push(remaining);
  }
  return result;
}
