// Ported from homr (https://github.com/liebharc/homr), homr/bounding_boxes.py, AGPL-3.0 with homr's exception.
import * as constants from './constants.ts';
import { cv, mat, matFromArray, matVector, pointVector, withMats } from './cv.ts';
import { type Image, toMat } from './image.ts';
import { cropImage } from './imageUtils.ts';
import type { NdArray } from './ndarray.ts';
import { floorDiv, pyInt } from './python.ts';

export type Point = [number, number];
/** OpenCV's RotatedRect as Python gives it: ((x, y), (width, height), angle). */
export type RotatedRect = [Point, [number, number], number];
/** (x1, y1, x2, y2). */
export type Rect = [number, number, number, number];
export type Polygon = Point[];

/**
 * cv2.boxPoints(box): OpenCV's RotatedRect::points, in single precision as its C++ computes it. OpenCV.js's own
 * RotatedRect.points is JavaScript in double precision, which rounds differently.
 */
export function boxPoints(box: RotatedRect): Point[] {
  const f = Math.fround;
  const [cx, cy] = [f(box[0][0]), f(box[0][1])];
  const [w, h] = [f(box[1][0]), f(box[1][1])];
  const angle = (box[2] * Math.PI) / 180;
  const b = f(f(Math.cos(angle)) * 0.5);
  const a = f(f(Math.sin(angle)) * 0.5);
  const p0: Point = [f(f(cx - f(a * h)) - f(b * w)), f(f(cy + f(b * h)) - f(a * w))];
  const p1: Point = [f(f(cx + f(a * h)) - f(b * w)), f(f(cy - f(b * h)) - f(a * w))];
  return [p0, p1, [f(f(2 * cx) - p0[0]), f(f(2 * cy) - p0[1])], [f(f(2 * cx) - p1[0]), f(f(2 * cy) - p1[1])]];
}

/** cv2.boxPoints(box).astype(np.int64): the corners, cut towards zero. */
export const boxPointsInt = (box: RotatedRect): Polygon =>
  boxPoints(box).map(([x, y]) => [Math.trunc(x), Math.trunc(y)]);

/** cv2.ellipse2Poly(center, axes, angle, 0, 360, 1). */
export function ellipse2Poly(center: Point, axes: Point, angle: number): Polygon {
  const out = pointVector();
  try {
    cv().ellipse2Poly({ x: center[0], y: center[1] }, { width: axes[0], height: axes[1] }, angle, 0, 360, 1, out);
    const points: Polygon = [];
    for (let i = 0; i < out.size(); i++) {
      const p = out.get(i);
      points.push([p.x, p.y]);
    }
    return points;
  } finally {
    out.delete();
  }
}

export function calculateEdgesOfRotatedRectangle(box: RotatedRect): [Point, Point, Point, Point] {
  const [hw, hh] = [box[1][0] / 2, box[1][1] / 2];
  const [cx, cy] = box[0];
  return [
    [cx - hw, cy - hh],
    [cx - hw, cy + hh],
    [cx + hw, cy - hh],
    [cx + hw, cy + hh],
  ];
}

const polygonMat = (polygon: Polygon, type: number) => matFromArray(polygon.length, 1, type, polygon.flat());

export function doPolygonsOverlap(poly1: Polygon, poly2: Polygon): boolean {
  return withMats((keep) => {
    const a = keep(polygonMat(poly1, cv().CV_32FC2));
    const b = keep(polygonMat(poly2, cv().CV_32FC2));
    const area = cv().intersectConvexConvex(a, b, keep(mat()), true);
    if (area > 0) return true;
    // Polygons that only touch have no area in common, but count as overlapping.
    const ai = keep(polygonMat(poly1, cv().CV_32SC2));
    const bi = keep(polygonMat(poly2, cv().CV_32SC2));
    for (const [x, y] of poly1) if (cv().pointPolygonTest(bi, { x, y }, false) >= 0) return true;
    for (const [x, y] of poly2) if (cv().pointPolygonTest(ai, { x, y }, false) >= 0) return true;
    return false;
  });
}

export abstract class AnyPolygon {
  constructor(public polygon: Polygon) {}
}

export class BoundingBox extends AnyPolygon {
  center: Point;
  size: [number, number];
  rotatedBox: RotatedRect;

  constructor(
    public box: Rect,
    public contours: NdArray | null,
    public debugId = 0,
  ) {
    const center: Point = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    const size: [number, number] = [box[2] - box[0], box[3] - box[1]];
    super(boxPointsInt([center, size, 0]));
    this.center = center;
    this.size = size;
    this.rotatedBox = [center, size, 0];
  }

  extract(image: Image): Image {
    return cropImage(image, this.box[0], this.box[1], this.box[2] + 1, this.box[3] + 1);
  }

  blankEverythingOutsideOfBox(image: Image): Image {
    const [x1, y1, x2, y2] = this.box;
    const c = image.channels;
    const data = new Uint8Array(image.data.length).fill(255);
    for (let y = Math.max(0, y1); y < Math.min(image.height, y2); y++) {
      const from = (y * image.width + Math.max(0, x1)) * c;
      const to = (y * image.width + Math.min(image.width, x2)) * c;
      if (to > from) data.set(image.data.subarray(from, to), from);
    }
    return { ...image, data };
  }

  increaseSizeInEachDimension(increase: number, imageSize: [number, number]): BoundingBox {
    return new BoundingBox(
      [
        Math.max(this.box[0] - increase, 0),
        Math.max(this.box[1] - increase, 0),
        Math.min(this.box[2] + increase, imageSize[1]),
        Math.min(this.box[3] + increase, imageSize[0]),
      ],
      this.contours,
      this.debugId,
    );
  }
}

export abstract class AngledBoundingBox extends AnyPolygon {
  box: RotatedRect;
  center: Point;
  size: [number, number];
  angle: number;
  topLeft: Point;
  bottomLeft: Point;
  topRight: Point;
  bottomRight: Point;

  constructor(
    box: RotatedRect,
    public contours: NdArray | null,
    polygon: Polygon,
    public debugId = 0,
  ) {
    super(polygon);
    let angle = box[2];
    const [[x, y], [w, h]] = box;
    if (angle > 135) this.box = [[x, y], [w, h], angle - 180];
    else if (angle < -135) this.box = [[x, y], [w, h], angle + 180];
    else if (angle > 45) this.box = [[x, y], [h, w], angle - 90];
    else if (angle < -45) this.box = [[x, y], [h, w], angle + 90];
    else this.box = [[x, y], [w, h], angle];
    angle = this.box[2];
    this.center = this.box[0];
    this.size = this.box[1];
    this.angle = angle;
    [this.topLeft, this.bottomLeft, this.topRight, this.bottomRight] = calculateEdgesOfRotatedRectangle(this.box);
  }

  isOverlapping(other: AnyPolygon): boolean {
    if (!this.canShapesPossiblyTouch(other)) return false;
    return doPolygonsOverlap(this.polygon, other.polygon);
  }

  isOverlappingWithAny(others: readonly AngledBoundingBox[]): boolean {
    return others.some((other) => this.isOverlapping(other));
  }

  /** A fast check: false means the shapes don't touch, true that they might. */
  canShapesPossiblyTouch(other: AnyPolygon): boolean {
    const [center1, axes1] = this.box;
    let center2: Point;
    let axes2: readonly number[];
    if (other instanceof BoundingBox) [center2, axes2] = other.rotatedBox;
    else if (other instanceof AngledBoundingBox) [center2, axes2] = other.box;
    else throw new Error(`Unknown type ${other.constructor.name}`);
    const distance = ((center1[0] - center2[0]) ** 2 + (center1[1] - center2[1]) ** 2) ** 0.5;
    return !(distance > Math.max(...axes1) + Math.max(...axes2));
  }

  /** The key of Python's hash and ==: the box. */
  get key(): string {
    return JSON.stringify(this.box);
  }

  /** Python's ==: the same box. */
  equals(other: unknown): boolean {
    return other instanceof AngledBoundingBox && JSON.stringify(this.box) === JSON.stringify(other.box);
  }
}

export class RotatedBoundingBox extends AngledBoundingBox {
  constructor(box: RotatedRect, contours: NdArray | null, debugId = 0) {
    // The polygon is made from the box as given, before its angle is brought into -45..45.
    super(box, contours, boxPointsInt(box), debugId);
  }

  isIntersecting(other: RotatedBoundingBox): boolean {
    if (!this.canShapesPossiblyTouch(other)) return false;
    const rect = (b: RotatedRect) => ({
      center: { x: b[0][0], y: b[0][1] },
      size: { width: b[1][0], height: b[1][1] },
      angle: b[2],
    });
    return withMats((keep) => cv().rotatedRectangleIntersection(rect(this.box), rect(other.box), keep(mat())) !== 0);
  }

  ensureMinDimension(minWidth: number, minHeight: number): RotatedBoundingBox {
    return this.with([
      this.box[0],
      [Math.max(this.box[1][0], minWidth), Math.max(this.box[1][1], minHeight)],
      this.box[2],
    ]);
  }

  makeBoxThicker(thickness: number): RotatedBoundingBox {
    if (thickness <= 0) return this;
    return this.with([this.box[0], [this.box[1][0] + thickness, this.box[1][1] + thickness], this.box[2]]);
  }

  moveToXHorizontalBy(xDelta: number): RotatedBoundingBox {
    return this.with([[this.center[0] + xDelta, this.center[1]], this.box[1], this.box[2]]);
  }

  makeBoxTaller(thickness: number): RotatedBoundingBox {
    return this.with([this.box[0], [this.box[1][0], this.box[1][1] + thickness], this.box[2]]);
  }

  makeBoxTallerKeepCenter(thickness: number): RotatedBoundingBox {
    return this.with([
      [this.box[0][0], this.box[0][1] - floorDiv(thickness, 2)],
      [this.box[1][0], this.box[1][1] + thickness],
      this.box[2],
    ]);
  }

  getCenterExtrapolated(x: number): number {
    return (x - this.box[0][0]) * Math.tan((this.box[2] / 180) * Math.PI) + this.box[0][1];
  }

  isOverlappingExtrapolated(other: RotatedBoundingBox, unitSize: number): boolean {
    const [left, right] = this.box[0][0] > other.box[0][0] ? [other, this] : [this, other];
    const centerX = (left.center[0] + right.center[0]) * 0.5;
    const tolerance = constants.toleranceForStaffLineDetection(unitSize);
    const maxGap = constants.maxLineGapSize(unitSize);
    if (
      centerX - left.center[0] - floorDiv(left.size[0], 2) > maxGap ||
      right.center[0] - centerX - floorDiv(right.size[0], 2) > maxGap
    )
      return false;
    const leftY = (centerX - left.box[0][0]) * Math.tan((left.box[2] * Math.PI) / 180) + left.box[0][1];
    const rightY = (centerX - right.box[0][0]) * Math.tan((right.box[2] * Math.PI) / 180) + right.box[0][1];
    return Math.abs(leftY - rightY) <= tolerance;
  }

  private with(box: RotatedRect): RotatedBoundingBox {
    return new RotatedBoundingBox(box, this.contours, this.debugId);
  }
}

export class BoundingEllipse extends AngledBoundingBox {
  constructor(box: RotatedRect, contours: NdArray | null, debugId = 0) {
    super(
      box,
      contours,
      ellipse2Poly([pyInt(box[0][0]), pyInt(box[0][1])], [pyInt(box[1][0] / 2), pyInt(box[1][1] / 2)], pyInt(box[2])),
      debugId,
    );
  }

  makeBoxThicker(thickness: number): BoundingEllipse {
    return new BoundingEllipse(
      [this.box[0], [this.box[1][0] + thickness, this.box[1][1] + thickness], this.box[2]],
      this.contours,
      this.debugId,
    );
  }

  makeBoxTaller(thickness: number): RotatedBoundingBox {
    return new RotatedBoundingBox(
      [this.box[0], [this.box[1][0], this.box[1][1] + thickness], this.box[2]],
      this.contours,
      this.debugId,
    );
  }
}

// Making boxes from masks.

/** A contour as homr has it: int32 points of shape (n, 1, 2). */
export const contourOf = (points: Int32Array): NdArray => ({
  shape: [points.length / 2, 1, 2],
  dtype: 'int32',
  data: points,
});

const contourMat = (contour: NdArray) => matFromArray(contour.shape[0], 1, cv().CV_32SC2, contour.data as Int32Array);

/** cv2.findContours(image, mode, CHAIN_APPROX_SIMPLE)[0], in OpenCV's order. */
export function findContours(image: Image, mode: number): NdArray[] {
  return withMats((keep) => {
    const contours = keep(matVector());
    cv().findContours(keep(toMat(image)), contours, keep(mat()), mode, cv().CHAIN_APPROX_SIMPLE);
    const result: NdArray[] = [];
    for (let i = 0; i < contours.size(); i++) {
      const contour = keep(contours.get(i));
      result.push(contourOf((contour.data32S as Int32Array).slice()));
    }
    return result;
  });
}

const toRotatedRect = (r: {
  center: { x: number; y: number };
  size: { width: number; height: number };
  angle: number;
}): RotatedRect => [[r.center.x, r.center.y], [r.size.width, r.size.height], r.angle];

export const minAreaRect = (contour: NdArray): RotatedRect =>
  withMats((keep) => toRotatedRect(cv().minAreaRect(keep(contourMat(contour)))));

const fitEllipse = (contour: NdArray): RotatedRect =>
  withMats((keep) => toRotatedRect(cv().fitEllipse(keep(contourMat(contour)))));

const hasValidSize = (box: RotatedRect) =>
  !Number.isNaN(box[1][0]) && !Number.isNaN(box[1][1]) && box[1][0] > 0 && box[1][1] > 0;

export function createRotatedBoundingBoxes(
  image: Image,
  {
    skipMerging = false,
    minSize = null,
    maxSize = null,
    thickenBoxes = null,
  }: {
    skipMerging?: boolean;
    minSize?: [number, number] | null;
    maxSize?: [number, number] | null;
    thickenBoxes?: number | null;
  } = {},
): RotatedBoundingBox[] {
  let boxes: RotatedBoundingBox[] = [];
  for (const [i, contour] of findContours(image, cv().RETR_TREE).entries()) {
    const fit = minAreaRect(contour);
    if (!hasValidSize(fit)) continue;
    const box = new RotatedBoundingBox(fit, contour, i);
    if (minSize && (box.size[0] < minSize[0] || box.size[1] < minSize[1])) continue;
    if (maxSize) {
      if (maxSize[0] > 0 && box.size[0] > maxSize[0]) continue;
      if (maxSize[1] > 0 && box.size[1] > maxSize[1]) continue;
    }
    boxes.push(box);
  }
  if (skipMerging) return boxes;
  if (thickenBoxes !== null) boxes = boxes.map((box) => box.makeBoxThicker(thickenBoxes));
  return getBoxForWholeGroup(mergeOverlayingBoundingBoxes(boxes));
}

export const createRotatedBoundingBox = (contour: NdArray, debugId: number) =>
  new RotatedBoundingBox(minAreaRect(contour), contour, debugId);

export function createBoundingEllipses(
  image: Image,
  {
    skipMerging = false,
    minSize = null,
    maxSize = null,
  }: { skipMerging?: boolean; minSize?: [number, number] | null; maxSize?: [number, number] | null } = {},
): BoundingEllipse[] {
  const boxes: BoundingEllipse[] = [];
  for (const [i, contour] of findContours(image, cv().RETR_TREE).entries()) {
    // OpenCV needs at least five points to fit an ellipse.
    if (contour.shape[0] < 5) continue;
    const fit = fitEllipse(contour);
    if (!hasValidSize(fit)) continue;
    const box = new BoundingEllipse(fit, contour, i);
    if (minSize && (box.size[0] < minSize[0] || box.size[1] < minSize[1])) continue;
    if (maxSize && (box.size[0] > maxSize[0] || box.size[1] > maxSize[1])) continue;
    boxes.push(box);
  }
  if (skipMerging) return boxes;
  return getEllipseForWholeGroup(mergeOverlayingBoundingBoxes(boxes));
}

const concatenate = (group: readonly AngledBoundingBox[]): NdArray => {
  const parts = group.map((box) => box.contours!.data as Int32Array);
  const data = new Int32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  return contourOf(data);
};

function getEllipseForWholeGroup(groups: AngledBoundingBox[][]): BoundingEllipse[] {
  return groups.map((group) => {
    const contour = concatenate(group);
    return new BoundingEllipse(minAreaRect(contour), contour);
  });
}

function getBoxForWholeGroup(groups: AngledBoundingBox[][]): RotatedBoundingBox[] {
  return groups.map((group) => {
    const contour = concatenate(group);
    return new RotatedBoundingBox(minAreaRect(contour), contour);
  });
}

export class UnionFind {
  parent: number[];
  rank: number[];

  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
    this.rank = new Array(n).fill(0);
  }

  find(x: number): number {
    if (this.parent[x] !== x) this.parent[x] = this.find(this.parent[x]);
    return this.parent[x];
  }

  union(x: number, y: number) {
    const [rootX, rootY] = [this.find(x), this.find(y)];
    if (rootX === rootY) return;
    if (this.rank[rootX] > this.rank[rootY]) this.parent[rootY] = rootX;
    else if (this.rank[rootX] < this.rank[rootY]) this.parent[rootX] = rootY;
    else {
      this.parent[rootY] = rootX;
      this.rank[rootX]++;
    }
  }
}

/** The boxes from `start` on that might touch a box; the exact check follows. */
export function touchCandidates(boxes: readonly AngledBoundingBox[], box: AngledBoundingBox, start: number): number[] {
  const result: number[] = [];
  const major = Math.max(...box.box[1]);
  for (let j = start; j < boxes.length; j++) {
    const other = boxes[j].box;
    const distance = Math.hypot(other[0][0] - box.box[0][0], other[0][1] - box.box[0][1]);
    // +1 as margin for rounding.
    if (distance <= Math.max(...other[1]) + major + 1) result.push(j);
  }
  return result;
}

export function mergeOverlayingBoundingBoxes<T extends AngledBoundingBox>(boxes: readonly T[]): T[][] {
  const n = boxes.length;
  const uf = new UnionFind(n);
  for (let i = 0; i < n - 1; i++)
    for (const j of touchCandidates(boxes, boxes[i], i + 1))
      if (uf.find(i) !== uf.find(j) && boxes[i].isOverlapping(boxes[j])) uf.union(i, j);
  const groups = new Map<number, T[]>();
  for (let i = 0; i < n; i++) {
    const root = uf.find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(boxes[i]);
  }
  return [...groups.values()];
}
