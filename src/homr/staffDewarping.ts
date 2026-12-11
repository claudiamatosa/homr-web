// Ported from homr (https://github.com/liebharc/homr), homr/staff_dewarping.py, AGPL-3.0 with homr's exception.
// Straightens a bent staff with a piecewise affine transformation over Delaunay triangles. NumPy computes most of it
// in single precision (a Python float meeting a float32 stays float32), which Math.fround follows.
import type { Point } from './boundingBoxes.ts';
import { cv, mat, matFromArray, withMats } from './cv.ts';
import { Subdiv2D } from './delaunay.ts';
import type { Image } from './image.ts';
import type { Staff } from './model.ts';
import { pyInt } from './python.ts';

const f = Math.fround;
type Triangle = [Point, Point, Point];
/** A 2 × 3 affine matrix, row by row. */
type Affine = [number, number, number, number, number, number];

export class DelaunayTriangulation {
  simplices: [number, number, number][] = [];

  constructor(public points: Point[]) {
    if (points.length < 3) throw new Error('Need at least 3 points for triangulation');
    const rect = withMats((keep) =>
      cv().boundingRect(keep(matFromArray(points.length, 1, cv().CV_32FC2, points.flat()))),
    );
    const subdiv = new Subdiv2D([rect.x - 10, rect.y - 10, rect.width + 20, rect.height + 20]);
    for (const point of points) subdiv.insert(point);
    for (const t of subdiv.getTriangleList()) {
      const indices = [0, 2, 4].map((k) => this.findPointIndex([t[k], t[k + 1]]));
      if (indices.every((i) => i !== null)) this.simplices.push(indices as [number, number, number]);
    }
  }

  /** The first point within 1e-3, by NumPy's single-precision norm. */
  private findPointIndex(point: Point): number | null {
    let best = -1;
    let bestDistance = Infinity;
    for (const [i, [x, y]] of this.points.entries()) {
      const dx = f(x - point[0]);
      const dy = f(y - point[1]);
      const distance = f(Math.sqrt(f(f(dx * dx) + f(dy * dy))));
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    return bestDistance < 1e-3 ? best : null;
  }

  /** The first triangle containing the point, by barycentric coordinates. */
  findSimplex(point: Point): number {
    for (const [j, simplex] of this.simplices.entries())
      if (pointInTriangle(point, simplex.map((i) => this.points[i]) as Triangle)) return j;
    return -1;
  }
}

function pointInTriangle([x, y]: Point, [[x0, y0], [x1, y1], [x2, y2]]: Triangle): boolean {
  const denom = f(f(f(y1 - y2) * f(x0 - x2)) + f(f(x2 - x1) * f(y0 - y2)));
  if (Math.abs(denom) < 1e-10) return false;
  const a = f(f(f(f(y1 - y2) * f(x - x2)) + f(f(x2 - x1) * f(y - y2))) / denom);
  const b = f(f(f(f(y2 - y0) * f(x - x2)) + f(f(x0 - x2) * f(y - y2))) / denom);
  const c = f(f(1 - a) - b);
  return a >= -1e-10 && b >= -1e-10 && c >= -1e-10;
}

/** homr's _is_point_in_triangle, in single precision against float32 corners. */
function isPointInTriangle(point: Point, [a, b, c]: Triangle): boolean {
  const cross = (p: Point, q: Point) =>
    f(f(f(q[0] - p[0]) * f(point[1] - p[1])) - f(f(q[1] - p[1]) * f(point[0] - p[0])));
  const [d1, d2, d3] = [cross(a, b), cross(b, c), cross(c, a)];
  const negative = d1 < 0 || d2 < 0 || d3 < 0;
  const positive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(negative && positive);
}

function isDegenerate([p0, p1, p2]: Triangle): boolean {
  const v1 = [f(p1[0] - p0[0]), f(p1[1] - p0[1])];
  const v2 = [f(p2[0] - p0[0]), f(p2[1] - p0[1])];
  return f(Math.abs(f(f(v1[0] * v2[1]) - f(v1[1] * v2[0]))) / 2) < 1e-6;
}

function getAffineTransform(src: Triangle, dst: Triangle): Affine {
  return withMats((keep) => {
    const m = keep(
      cv().getAffineTransform(
        keep(matFromArray(3, 1, cv().CV_32FC2, src.flat())),
        keep(matFromArray(3, 1, cv().CV_32FC2, dst.flat())),
      ),
    );
    return Array.from(m.data64F as Float64Array) as Affine;
  });
}

function invertAffineTransform(m: Affine): Affine {
  return withMats((keep) => {
    const out = keep(mat());
    cv().invertAffineTransform(keep(matFromArray(2, 3, cv().CV_64F, m)), out);
    return Array.from(out.data64F as Float64Array) as Affine;
  });
}

/** mat @ [x, y, 1] with the point in float32, as NumPy upcasts it. */
const apply = (m: Affine, [x, y]: Point): Point => {
  const [px, py] = [f(x), f(y)];
  return [m[0] * px + m[1] * py + m[2], m[3] * px + m[4] * py + m[5]];
};

export class PiecewiseAffineTransform {
  srcPoints: Point[] = [];
  dstPoints: Point[] = [];
  triangulation: DelaunayTriangulation | null = null;
  affineMatrices: (Affine | null)[] = [];

  estimate(src: Point[], dst: Point[]) {
    this.srcPoints = src.map(([x, y]) => [f(x), f(y)]);
    this.dstPoints = dst.map(([x, y]) => [f(x), f(y)]);
    this.triangulation = new DelaunayTriangulation(this.srcPoints);
    this.affineMatrices = this.triangulation.simplices.map((simplex) => {
      const s = simplex.map((i) => this.srcPoints[i]) as Triangle;
      const d = simplex.map((i) => this.dstPoints[i]) as Triangle;
      if (isDegenerate(s) || isDegenerate(d)) return null;
      try {
        return getAffineTransform(s, d);
      } catch {
        return null;
      }
    });
  }

  transformPoint(point: Point): Point {
    if (this.triangulation === null) return point;
    const index = this.triangulation.findSimplex([f(point[0]), f(point[1])]);
    if (index === -1 || index >= this.affineMatrices.length) return point;
    const m = this.affineMatrices[index];
    return m === null ? point : apply(m, point);
  }

  /** Maps a point of the warped image back, by the same triangles, looked up by their destination corners. */
  inverseTransformPoint(point: Point): Point {
    if (this.triangulation === null) return point;
    for (const [j, simplex] of this.triangulation.simplices.entries()) {
      const m = this.affineMatrices[j];
      if (m === null || !isPointInTriangle(point, simplex.map((i) => this.dstPoints[i]) as Triangle)) continue;
      return apply(invertAffineTransform(m), point);
    }
    return point;
  }

  /** Warps a gray image triangle by triangle; pixels no triangle covers get fill. */
  warpImage(image: Image, fill = 1): Image {
    if (this.triangulation === null) return image;
    const { width, height } = image;
    const output = new Uint8Array(width * height).fill(fill);
    withMats((keep) => {
      const source = keep(mat(height, width, cv().CV_8UC1));
      source.data.set(image.data);
      for (const [j, simplex] of this.triangulation!.simplices.entries()) {
        if (this.affineMatrices[j] === null) continue;
        const s = simplex.map((i) => this.srcPoints[i]) as Triangle;
        const d = simplex.map((i) => this.dstPoints[i]) as Triangle;
        if (isDegenerate(s) || isDegenerate(d)) continue;
        const bounds = (t: Triangle) => cv().boundingRect(keep(matFromArray(3, 1, cv().CV_32FC2, t.flat())));
        const sr = bounds(s);
        const dr = bounds(d);
        if (sr.width <= 0 || sr.height <= 0 || dr.width <= 0 || dr.height <= 0) continue;
        const sc = s.map(([x, y]) => [f(x - sr.x), f(y - sr.y)]) as Triangle;
        const dc = d.map(([x, y]) => [f(x - dr.x), f(y - dr.y)]) as Triangle;
        if (isDegenerate(sc) || isDegenerate(dc)) continue;
        let warp: Affine;
        try {
          warp = getAffineTransform(sc, dc);
        } catch {
          continue;
        }
        // image[y:y+h, x:x+w], with NumPy's clipping.
        const x0 = Math.max(0, Math.min(width, sr.x));
        const y0 = Math.max(0, Math.min(height, sr.y));
        const x1 = Math.max(x0, Math.min(width, sr.x + sr.width));
        const y1 = Math.max(y0, Math.min(height, sr.y + sr.height));
        if (x1 <= x0 || y1 <= y0) continue;
        const cropped = keep(source.roi(new (cv().Rect)(x0, y0, x1 - x0, y1 - y0)));
        const warped = keep(mat());
        cv().warpAffine(
          cropped,
          warped,
          keep(matFromArray(2, 3, cv().CV_64F, warp)),
          new (cv().Size)(dr.width, dr.height),
          cv().INTER_LINEAR,
          cv().BORDER_CONSTANT,
          new (cv().Scalar)(fill, fill, fill, fill),
        );
        const triangleMask = keep(mat(dr.height, dr.width, cv().CV_8UC1, [0, 0, 0, 0]));
        const corners = keep(
          matFromArray(
            3,
            1,
            cv().CV_32SC2,
            dc.flat().map((v) => Math.trunc(v)),
          ),
        );
        cv().fillConvexPoly(triangleMask, corners, new (cv().Scalar)(255), cv().LINE_8, 0);
        const [ty0, ty1] = [Math.max(0, dr.y), Math.min(height, dr.y + dr.height)];
        const [tx0, tx1] = [Math.max(0, dr.x), Math.min(width, dr.x + dr.width)];
        if (ty1 <= ty0 || tx1 <= tx0) continue;
        const w = warped.data as Uint8Array;
        const m = triangleMask.data as Uint8Array;
        for (let y = ty0; y < ty1; y++)
          for (let x = tx0; x < tx1; x++) {
            const k = (y - dr.y) * dr.width + (x - dr.x);
            if (m[k] > 0) output[y * width + x] = w[k];
          }
      }
    });
    return { width, height, channels: 1, data: output };
  }
}

export class StaffDewarping {
  constructor(public tform: PiecewiseAffineTransform | null) {}

  dewarp(image: Image, fill = 1): Image {
    return this.tform === null ? image : this.tform.warpImage(image, fill);
  }

  dewarpPoint = (point: Point): Point => (this.tform === null ? point : this.tform.transformPoint(point));
  undewarpPoint = (point: Point): Point => (this.tform === null ? point : this.tform.inverseTransformPoint(point));
}

const isPointOnImage = ([x, y]: Point, image: Image) => {
  const margin = 10;
  return !(x < margin || x > image.width - margin || y < margin || y > image.height - margin);
};

/** Points along the staff as it is (span) and as it should be, straight (optimal). */
export function calculateSpanAndOptimalPoints(staff: Staff, image: Image): [Point[][], Point[][]] {
  const span: Point[][] = [];
  const optimal: Point[][] = [];
  let firstYOffset: number | null = null;
  const step = pyInt(image.height / 6);
  if (step === 0) return [span, optimal];
  for (let y = 2; y < image.height - 2; y += step) {
    const line: Point[] = [];
    for (let x = 2; x < image.width; x += 80) {
      const values = staff.getAt(x);
      if (values === null) continue;
      const yOffset = values.y[2];
      let yDelta: number;
      // As homr's `if not first_y_offset`: an offset of 0 counts as none yet.
      if (!firstYOffset) {
        firstYOffset = yOffset;
        yDelta = 0;
      } else yDelta = pyInt(yOffset - firstYOffset);
      const point: Point = [x, y + yDelta];
      if (isPointOnImage(point, image)) line.push(point);
    }
    if (line.length > 2) {
      const average = line.reduce((sum, p) => sum + p[1], 0) / line.length;
      span.push(line);
      optimal.push(line.map(([x]) => [x, pyInt(average)]));
    }
  }
  return [span, optimal];
}

export function calculateDewarpTransformation(image: Image, source: Point[][], destination: Point[][]): StaffDewarping {
  const withEnds = (lines: Point[][]) =>
    lines.map((line) => {
      const withFirst: Point[] = [[0, line[0][1]], ...line];
      return [...withFirst, [image.width, withFirst[withFirst.length - 1][1]] as Point];
    });
  const withEdges = (lines: Point[][]): Point[][] => [
    [
      [0, 0],
      [image.width, 0],
    ],
    ...lines,
    [
      [0, image.height],
      [image.width, image.height],
    ],
  ];
  const tform = new PiecewiseAffineTransform();
  tform.estimate(withEdges(withEnds(source)).flat(), withEdges(withEnds(destination)).flat());
  return new StaffDewarping(tform);
}

export function dewarpStaffImage(image: Image, staff: Staff): StaffDewarping {
  try {
    const [span, optimal] = calculateSpanAndOptimalPoints(staff, image);
    return calculateDewarpTransformation(image, span, optimal);
  } catch {
    return new StaffDewarping(null);
  }
}
