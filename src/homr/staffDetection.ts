// Ported from homr (https://github.com/liebharc/homr), homr/staff_detection.py, AGPL-3.0 with homr's exception.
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
