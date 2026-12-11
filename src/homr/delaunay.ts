// A port of OpenCV 5.0.0's Subdiv2D (modules/geometry/src/subdivision2d.cpp, Apache-2.0, the OpenCV authors):
// Delaunay triangulation by inserting points one by one into a quad-edge structure. homr uses it to straighten
// staffs; OpenCV.js 5.0 doesn't include it. Points on a common circle make several triangulations valid, and this
// gives OpenCV's, as Python's cv2.Subdiv2D does. Coordinates are single precision, as OpenCV's Point2f.

const f = Math.fround;
const FLT_EPSILON = 1.1920928955078125e-7;
const NEXT_AROUND_LEFT = 0x13;
const PREV_AROUND_ORG = 0x11;
const PREV_AROUND_DST = 0x33;
const PREV_AROUND_LEFT = 0x20;
const PTLOC_ERROR = -2;
const PTLOC_INSIDE = 0;
const PTLOC_VERTEX = 1;
const PTLOC_ON_EDGE = 2;

type Point2f = [number, number];

interface QuadEdge {
  next: [number, number, number, number];
  pt: [number, number, number, number];
}
interface Vertex {
  pt: Point2f;
  firstEdge: number;
  type: number;
}

const quadEdge = (edge = -1): QuadEdge =>
  edge < 0
    ? { next: [0, 0, 0, 0], pt: [0, 0, 0, 0] }
    : { next: [edge, edge + 3, edge + 2, edge + 1], pt: [0, 0, 0, 0] };

const triangleArea = (a: Point2f, b: Point2f, c: Point2f) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function isPtInCircle3(pt: Point2f, a: Point2f, b: Point2f, c: Point2f): number {
  const eps = FLT_EPSILON * 0.125;
  let value = (a[0] * a[0] + a[1] * a[1]) * triangleArea(b, c, pt);
  value -= (b[0] * b[0] + b[1] * b[1]) * triangleArea(a, c, pt);
  value += (c[0] * c[0] + c[1] * c[1]) * triangleArea(a, b, pt);
  value -= (pt[0] * pt[0] + pt[1] * pt[1]) * triangleArea(a, b, c);
  return value > eps ? 1 : value < -eps ? -1 : 0;
}

export class Subdiv2D {
  private vtx: Vertex[] = [];
  private qedges: QuadEdge[] = [];
  private freeQEdge = 0;
  private freePoint = 0;
  private recentEdge = 0;
  private topLeft: Point2f;
  private bottomRight: Point2f;

  /** Subdiv2D(Rect): initDelaunay with an integer rectangle (x, y, width, height). */
  constructor([x, y, width, height]: [number, number, number, number]) {
    const big = f(6 * Math.max(width, height));
    const [rx, ry] = [f(x), f(y)];
    this.topLeft = [rx, ry];
    this.bottomRight = [f(rx + width), f(ry + height)];
    this.vtx.push({ pt: [0, 0], firstEdge: 0, type: -1 });
    this.qedges.push(quadEdge());
    const pA = this.newPoint([f(rx + big), ry]);
    const pB = this.newPoint([rx, f(ry + big)]);
    const pC = this.newPoint([f(rx - big), f(ry - big)]);
    const ab = this.newEdge();
    const bc = this.newEdge();
    const ca = this.newEdge();
    this.setEdgePoints(ab, pA, pB);
    this.setEdgePoints(bc, pB, pC);
    this.setEdgePoints(ca, pC, pA);
    this.splice(ab, ca ^ 2);
    this.splice(bc, ab ^ 2);
    this.splice(ca, bc ^ 2);
    this.recentEdge = ab;
  }

  private nextEdge = (edge: number) => this.qedges[edge >> 2].next[edge & 3];
  private rotateEdge = (edge: number, rotate: number) => (edge & ~3) + ((edge + rotate) & 3);

  private getEdge(edge: number, type: number): number {
    const e = this.qedges[edge >> 2].next[(edge + type) & 3];
    return (e & ~3) + ((e + (type >> 4)) & 3);
  }

  private edgeOrg = (edge: number) => this.qedges[edge >> 2].pt[edge & 3];
  private edgeDst = (edge: number) => this.qedges[edge >> 2].pt[(edge + 2) & 3];

  private splice(edgeA: number, edgeB: number) {
    const a = this.qedges[edgeA >> 2].next;
    const b = this.qedges[edgeB >> 2].next;
    const aNext = a[edgeA & 3];
    const bNext = b[edgeB & 3];
    const aRot = this.rotateEdge(aNext, 1);
    const bRot = this.rotateEdge(bNext, 1);
    a[edgeA & 3] = bNext;
    b[edgeB & 3] = aNext;
    const ar = this.qedges[aRot >> 2].next;
    const br = this.qedges[bRot >> 2].next;
    const aRotNext = ar[aRot & 3];
    ar[aRot & 3] = br[bRot & 3];
    br[bRot & 3] = aRotNext;
  }

  private setEdgePoints(edge: number, org: number, dst: number) {
    this.qedges[edge >> 2].pt[edge & 3] = org;
    this.qedges[edge >> 2].pt[(edge + 2) & 3] = dst;
    this.vtx[org].firstEdge = edge;
    this.vtx[dst].firstEdge = edge ^ 2;
  }

  private connectEdges(edgeA: number, edgeB: number): number {
    const edge = this.newEdge();
    this.splice(edge, this.getEdge(edgeA, NEXT_AROUND_LEFT));
    this.splice(edge ^ 2, edgeB);
    this.setEdgePoints(edge, this.edgeDst(edgeA), this.edgeOrg(edgeB));
    return edge;
  }

  private swapEdges(edge: number) {
    const sedge = edge ^ 2;
    const a = this.getEdge(edge, PREV_AROUND_ORG);
    const b = this.getEdge(sedge, PREV_AROUND_ORG);
    this.splice(edge, a);
    this.splice(sedge, b);
    this.setEdgePoints(edge, this.edgeDst(a), this.edgeDst(b));
    this.splice(edge, this.getEdge(a, NEXT_AROUND_LEFT));
    this.splice(sedge, this.getEdge(b, NEXT_AROUND_LEFT));
  }

  private isRightOf(pt: Point2f, edge: number): number {
    const area = triangleArea(pt, this.vtx[this.edgeDst(edge)].pt, this.vtx[this.edgeOrg(edge)].pt);
    return (area > 0 ? 1 : 0) - (area < 0 ? 1 : 0);
  }

  private newEdge(): number {
    if (this.freeQEdge <= 0) {
      this.qedges.push(quadEdge());
      this.freeQEdge = this.qedges.length - 1;
    }
    const edge = this.freeQEdge * 4;
    this.freeQEdge = this.qedges[edge >> 2].next[1];
    this.qedges[edge >> 2] = quadEdge(edge);
    return edge;
  }

  private deleteEdge(edge: number) {
    this.splice(edge, this.getEdge(edge, PREV_AROUND_ORG));
    const sedge = edge ^ 2;
    this.splice(sedge, this.getEdge(sedge, PREV_AROUND_ORG));
    const q = edge >> 2;
    this.qedges[q].next[0] = 0;
    this.qedges[q].next[1] = this.freeQEdge;
    this.freeQEdge = q;
  }

  private newPoint(pt: Point2f, firstEdge = 0): number {
    if (this.freePoint === 0) {
      this.vtx.push({ pt: [0, 0], firstEdge: 0, type: -1 });
      this.freePoint = this.vtx.length - 1;
    }
    const index = this.freePoint;
    this.freePoint = this.vtx[index].firstEdge;
    this.vtx[index] = { pt, firstEdge, type: 0 };
    return index;
  }

  private locate(pt: Point2f): { location: number; edge: number; vertex: number } {
    const maxEdges = this.qedges.length * 4;
    if (this.qedges.length < 4) throw new Error('Subdivision is empty');
    if (
      pt[0] < this.topLeft[0] ||
      pt[1] < this.topLeft[1] ||
      pt[0] >= this.bottomRight[0] ||
      pt[1] >= this.bottomRight[1]
    )
      throw new Error('The point is outside the subdivision');
    let edge = this.recentEdge;
    let location = PTLOC_ERROR;
    let vertex = 0;
    let rightOfCurr = this.isRightOf(pt, edge);
    if (rightOfCurr > 0) {
      edge ^= 2;
      rightOfCurr = -rightOfCurr;
    }
    for (let i = 0; i < maxEdges; i++) {
      const onext = this.nextEdge(edge);
      const dprev = this.getEdge(edge, PREV_AROUND_DST);
      const rightOfOnext = this.isRightOf(pt, onext);
      const rightOfDprev = this.isRightOf(pt, dprev);
      if (rightOfDprev > 0) {
        if (rightOfOnext > 0 || (rightOfOnext === 0 && rightOfCurr === 0)) {
          location = PTLOC_INSIDE;
          break;
        }
        rightOfCurr = rightOfOnext;
        edge = onext;
      } else if (rightOfOnext > 0) {
        if (rightOfDprev === 0 && rightOfCurr === 0) {
          location = PTLOC_INSIDE;
          break;
        }
        rightOfCurr = rightOfDprev;
        edge = dprev;
      } else if (rightOfCurr === 0 && this.isRightOf(this.vtx[this.edgeDst(onext)].pt, edge) >= 0) edge ^= 2;
      else {
        rightOfCurr = rightOfOnext;
        edge = onext;
      }
    }
    this.recentEdge = edge;
    if (location === PTLOC_INSIDE) {
      const org = this.vtx[this.edgeOrg(edge)].pt;
      const dst = this.vtx[this.edgeDst(edge)].pt;
      const t1 = Math.abs(pt[0] - org[0]) + Math.abs(pt[1] - org[1]);
      const t2 = Math.abs(pt[0] - dst[0]) + Math.abs(pt[1] - dst[1]);
      const t3 = Math.abs(org[0] - dst[0]) + Math.abs(org[1] - dst[1]);
      if (t1 < FLT_EPSILON) {
        location = PTLOC_VERTEX;
        vertex = this.edgeOrg(edge);
        edge = 0;
      } else if (t2 < FLT_EPSILON) {
        location = PTLOC_VERTEX;
        vertex = this.edgeDst(edge);
        edge = 0;
      } else if ((t1 < t3 || t2 < t3) && Math.abs(triangleArea(pt, org, dst)) < FLT_EPSILON) {
        location = PTLOC_ON_EDGE;
        vertex = 0;
      }
    }
    if (location === PTLOC_ERROR) {
      edge = 0;
      vertex = 0;
    }
    return { location, edge, vertex };
  }

  insert(point: [number, number]): number {
    const pt: Point2f = [f(point[0]), f(point[1])];
    let { location, edge: currEdge, vertex: currPoint } = this.locate(pt);
    if (location === PTLOC_ERROR) throw new Error('Bad size');
    if (location === PTLOC_VERTEX) return currPoint;
    if (location === PTLOC_ON_EDGE) {
      const deleted = currEdge;
      currEdge = this.getEdge(currEdge, PREV_AROUND_ORG);
      this.recentEdge = currEdge;
      this.deleteEdge(deleted);
    }
    if (currEdge === 0) throw new Error('No edge to insert at');
    currPoint = this.newPoint(pt);
    let baseEdge = this.newEdge();
    const firstPoint = this.edgeOrg(currEdge);
    this.setEdgePoints(baseEdge, firstPoint, currPoint);
    this.splice(baseEdge, currEdge);
    do {
      baseEdge = this.connectEdges(currEdge, baseEdge ^ 2);
      currEdge = this.getEdge(baseEdge, PREV_AROUND_ORG);
    } while (this.edgeDst(currEdge) !== firstPoint);
    currEdge = this.getEdge(baseEdge, PREV_AROUND_ORG);
    const maxEdges = this.qedges.length * 4;
    for (let i = 0; i < maxEdges; i++) {
      const tempEdge = this.getEdge(currEdge, PREV_AROUND_ORG);
      const tempDst = this.edgeDst(tempEdge);
      const currOrg = this.edgeOrg(currEdge);
      const currDst = this.edgeDst(currEdge);
      if (
        this.isRightOf(this.vtx[tempDst].pt, currEdge) > 0 &&
        isPtInCircle3(this.vtx[currOrg].pt, this.vtx[tempDst].pt, this.vtx[currDst].pt, this.vtx[currPoint].pt) < 0
      ) {
        this.swapEdges(currEdge);
        currEdge = this.getEdge(currEdge, PREV_AROUND_ORG);
      } else if (currOrg === firstPoint) break;
      else currEdge = this.getEdge(this.nextEdge(currEdge), PREV_AROUND_LEFT);
    }
    return currPoint;
  }

  /** Each triangle as [ax, ay, bx, by, cx, cy], those with a corner outside the rectangle left out. */
  getTriangleList(): number[][] {
    const triangles: number[][] = [];
    const total = this.qedges.length * 4;
    const mask = new Array<boolean>(total).fill(false);
    const [x, y] = this.topLeft;
    const width = f(this.bottomRight[0] - x);
    const height = f(this.bottomRight[1] - y);
    const contains = ([px, py]: Point2f) => x <= px && px < f(x + width) && y <= py && py < f(y + height);
    for (let i = 4; i < total; i += 2) {
      if (mask[i]) continue;
      const a = this.vtx[this.edgeOrg(i)].pt;
      if (!contains(a)) continue;
      const edgeB = this.getEdge(i, NEXT_AROUND_LEFT);
      const b = this.vtx[this.edgeOrg(edgeB)].pt;
      if (!contains(b)) continue;
      const edgeC = this.getEdge(edgeB, NEXT_AROUND_LEFT);
      const c = this.vtx[this.edgeOrg(edgeC)].pt;
      if (!contains(c)) continue;
      mask[i] = mask[edgeB] = mask[edgeC] = true;
      triangles.push([a[0], a[1], b[0], b[1], c[0], c[1]]);
    }
    return triangles;
  }
}
