import { describe, expect, it } from "vitest";
import { layoutGraph } from "../src/layout";
import { samplePlot } from "../src/plot";

describe("layoutGraph", () => {
  const g = {
    k: "graph" as const, area: [100, 100, 800, 400] as [number, number, number, number], dir: "LR" as const,
    nodes: [
      { id: "a", t: "Browser", c: "orange" as const },
      { id: "b", t: "Load balancer", c: "orange" as const },
      { id: "c", t: "App 1", c: "blue" as const },
      { id: "d", t: "App 2", c: "blue" as const },
      { id: "e", t: "Database", c: "green" as const, icon: "database" },
    ],
    edges: [
      { from: "a", to: "b", t: "HTTPS" }, { from: "b", to: "c" }, { from: "b", to: "d" },
      { from: "c", to: "e" }, { from: "d", to: "e" },
    ],
  };

  it("places every node inside the area without overlaps", () => {
    const L = layoutGraph(g);
    expect(L.nodes).toHaveLength(5);
    for (const n of L.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(100 - 0.5);
      expect(n.y).toBeGreaterThanOrEqual(100 - 0.5);
      expect(n.x + n.w).toBeLessThanOrEqual(900 + 0.5);
      expect(n.y + n.h).toBeLessThanOrEqual(500 + 0.5);
    }
    for (const p of L.nodes) for (const q of L.nodes) {
      if (p === q) continue;
      const overlap = p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
      expect(overlap, `${p.id}/${q.id}`).toBe(false);
    }
  });

  it("routes edges between their nodes, left to right", () => {
    const L = layoutGraph(g);
    expect(L.edges).toHaveLength(5);
    const ab = L.edges[0];
    expect(ab.t).toBe("HTTPS");
    expect(ab.pts.length).toBeGreaterThanOrEqual(2);
    expect(ab.pts[0][0]).toBeLessThan(ab.pts.at(-1)![0]);
  });
});

describe("samplePlot", () => {
  const base = { k: "plot" as const, area: [0, 0, 500, 300] as [number, number, number, number], x: [-Math.PI, Math.PI] as [number, number], y: [-1.2, 1.2] as [number, number], xl: "", yl: "" };

  it("maps a function into the plot area", () => {
    const P = samplePlot({ ...base, fns: [{ f: "sin(x)", c: "blue", t: "" }] });
    const pts = P.curves[0].segs.flat();
    expect(pts.length).toBeGreaterThan(50);
    for (const [x, y] of pts) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(500);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(300);
    }
    // sin(0) = 0 sits on the middle line
    const mid = pts.reduce((a, b) => (Math.abs(b[0] - 250) < Math.abs(a[0] - 250) ? b : a));
    expect(mid[1]).toBeCloseTo(150, -1);
  });

  it("breaks curves where they leave the window or blow up", () => {
    const P = samplePlot({ ...base, y: [-5, 5], fns: [{ f: "tan(x)", c: "blue", t: "" }] });
    expect(P.curves[0].segs.length).toBeGreaterThan(1);
  });

  it("refuses anything that isn't plain maths", () => {
    for (const f of ["import({})", "evaluate(\"1\")", "x = 3", "createUnit(\"foo\")", "f(x) = x"]) {
      expect(samplePlot({ ...base, fns: [{ f, c: "blue", t: "" }] }).curves[0].segs, f).toEqual([]);
    }
  });
});

import { safeFunction } from "../src/plot";
describe("safeFunction (3D surfaces)", () => {
  it("evaluates functions of x and y and refuses anything else", () => {
    expect(safeFunction("sin(x)*cos(y)", ["x", "y"])!({ x: Math.PI / 2, y: 0 })).toBeCloseTo(1);
    expect(safeFunction("z + 1", ["x", "y"])).toBeNull();
    expect(safeFunction("import({})", ["x", "y"])).toBeNull();
  });
});
