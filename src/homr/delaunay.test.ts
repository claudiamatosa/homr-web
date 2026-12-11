import { expect, test } from 'vitest';
import cases from './delaunay.cases.json' with { type: 'json' };
import { Subdiv2D } from './delaunay.ts';

test("triangulates as OpenCV's Subdiv2D does, in its order", () => {
  // Grids put four points on one circle, where the order of insertion decides the triangles: they must be
  // OpenCV's, not just any Delaunay triangulation. Made with Python's cv2.Subdiv2D.
  for (const [name, { rect, points, triangles }] of Object.entries(cases)) {
    const subdiv = new Subdiv2D(rect as [number, number, number, number]);
    for (const p of points) subdiv.insert(p as [number, number]);
    expect(subdiv.getTriangleList(), name).toEqual(triangles);
  }
});
