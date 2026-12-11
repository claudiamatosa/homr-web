// Ported from homr (https://github.com/liebharc/homr), homr/color_adjust.py, AGPL-3.0 with homr's exception.
import { cv, mat, track, withMats } from './cv.ts';
import { fromMat, type Image, toMat } from './image.ts';

export function applyClahe(image: Image): Image {
  return withMats((keep) => {
    const gray = keep(mat());
    cv().cvtColor(keep(toMat(image)), gray, cv().COLOR_BGR2GRAY);
    const clahe = keep(track(new (cv().CLAHE)(1.0, new (cv().Size)(8, 8))));
    const out = keep(mat());
    clahe.apply(gray, out);
    return fromMat(out);
  });
}
