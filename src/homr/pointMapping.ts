// Ported from homr (https://github.com/liebharc/homr), homr/point_mapping.py, AGPL-3.0 with homr's exception.
// Maps points back through the image transformations of the pipeline, to the image the user gave.
import type { Point } from './boundingBoxes.ts';

export type PointMapping = (point: Point) => Point;

export const identity: PointMapping = (point) => point;

/** The inverse of cropping an image at the top left corner (x, y). */
export const undoCrop =
  (x: number, y: number): PointMapping =>
  (point) => [point[0] + x, point[1] + y];

/** The inverse of resizing; shapes are NumPy's (height, width, ...). */
export function undoResize(shapeBefore: readonly number[], shapeAfter: readonly number[]): PointMapping {
  const scaleX = shapeAfter[1] / shapeBefore[1];
  const scaleY = shapeAfter[0] / shapeBefore[0];
  return (point) => [point[0] / scaleX, point[1] / scaleY];
}

/** Applies the mappings in order: list the inverse of the last transformation first. */
export const chain =
  (...mappings: PointMapping[]): PointMapping =>
  (point) =>
    mappings.reduce((p, m) => m(p), point);
