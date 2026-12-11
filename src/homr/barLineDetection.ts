// Ported from homr (https://github.com/liebharc/homr), homr/bar_line_detection.py, AGPL-3.0 with homr's exception.
import { boxPoints, type RotatedBoundingBox } from './boundingBoxes.ts';
import * as constants from './constants.ts';
import { cv, mat, withMats } from './cv.ts';
import { fromMat, type Image, toMat } from './image.ts';
import { BarLine, type Staff } from './model.ts';

export function prepareBarLineImage(image: Image): Image {
  return withMats((keep) => {
    const out = keep(mat());
    const kernel = keep(mat(5, 3, cv().CV_8UC1, [1, 0, 0, 0]));
    cv().dilate(
      keep(toMat(image)),
      out,
      kernel,
      new (cv().Point)(-1, -1),
      1,
      cv().BORDER_CONSTANT,
      cv().morphologyDefaultBorderValue(),
    );
    return fromMat(out);
  });
}

/** Keeps the bar line candidates of a bar line's size. */
export function detectBarLines(barLines: RotatedBoundingBox[], unitSize: number): RotatedBoundingBox[] {
  return barLines.filter(
    (b) => !(b.size[1] < constants.barLineMinHeight(unitSize)) && !(b.size[0] > constants.barLineMaxWidth(unitSize)),
  );
}

/**
 * Adds the bar lines which reach from the top to the bottom line of a staff, centred on its middle line. A bar
 * line through a whole system is added to each staff.
 */
export function addBarLinesToStaffs(staffs: Staff[], barLines: RotatedBoundingBox[]) {
  for (const barLine of barLines) {
    const corners = boxPoints(barLine.box).map(([x, y]) => ({ x, y }));
    // NumPy's mean of float32 values, in float32.
    const f = Math.fround;
    const x = f(f(f(f(corners[0].x + corners[1].x) + corners[2].x) + corners[3].x) / 4);
    const top = Math.min(...corners.map((c) => c.y));
    const bottom = Math.max(...corners.map((c) => c.y));
    for (const staff of staffs) {
      const point = staff.getAt(x);
      if (point === null) continue;
      const unit = (point.y[point.y.length - 1] - point.y[0]) / (point.y.length - 1);
      if (top <= point.y[0] + 0.5 * unit && bottom >= point.y[point.y.length - 1] - 0.5 * unit) {
        const middle = (point.y[0] + point.y[point.y.length - 1]) / 2;
        staff.addSymbol(new BarLine(barLine, [x, middle]));
      }
    }
  }
}
