import { describe, expect, it } from "vitest";
import type { DrawCmd } from "../src/protocol";
import { durationMs, partialPolyline, planBatch, polylineLength, shapePoints } from "../src/draw";

describe("drawing geometry", () => {
  it("measures and cuts polylines by fraction of length", () => {
    const pts: [number, number][] = [[0, 0], [100, 0], [100, 100]];
    expect(polylineLength(pts)).toBe(200);
    expect(partialPolyline(pts, 0)).toEqual([[0, 0]]);
    expect(partialPolyline(pts, 0.25)).toEqual([[0, 0], [50, 0]]);
    expect(partialPolyline(pts, 0.75)).toEqual([[0, 0], [100, 0], [100, 50]]);
    expect(partialPolyline(pts, 1)).toEqual(pts);
  });

  it("turns shapes into strokes that start and end where expected", () => {
    const rect = shapePoints({ k: "rect", p: [10, 10, 100, 50], c: "blue", w: 3 });
    expect(rect[0]).toEqual([10, 10]);
    expect(rect.at(-1)).toEqual([10, 10]);
    expect(polylineLength(rect)).toBe(300);
    const circle = shapePoints({ k: "circle", p: [0, 0, 10], c: "orange", w: 3 });
    expect(circle[0][0]).toBeCloseTo(10);
    expect(circle.at(-1)![0]).toBeCloseTo(10);
  });

  it("samples curves from start to end", () => {
    const pts = shapePoints({ k: "curve", p: [0, 0, 50, 100, 100, 0], c: "orange", w: 3 });
    expect(pts[0]).toEqual([0, 0]);
    expect(pts.at(-1)).toEqual([100, 0]);
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(50, 0);
  });

  it("finishes a batch in the first part of its sentence", () => {
    const cmds: DrawCmd[] = [
      { k: "line", p: [0, 0, 100, 0], c: "orange", w: 3 },
      { k: "line", p: [0, 0, 400, 0], c: "orange", w: 3 },
    ];
    const d = planBatch(cmds, 1500);
    expect(d.reduce((a, b) => a + b, 0)).toBeGreaterThan(600);
    expect(d.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1500 * 0.6 + 1);
    // a long sentence doesn't make the pen crawl
    expect(planBatch(cmds, 20000).reduce((a, b) => a + b, 0)).toBeLessThan(1200);
    expect(d[1]).toBeGreaterThan(d[0]);
    const fast = planBatch(cmds, 200);
    expect(fast.every((x) => x >= 60)).toBe(true);
  });

  it("draws fast enough to keep up with speech: every stroke under a second", () => {
    const long = durationMs({ k: "line", p: [0, 0, 1000, 600], c: "orange", w: 3 });
    const short = durationMs({ k: "line", p: [0, 0, 5, 0], c: "orange", w: 3 });
    const text = durationMs({ k: "text", p: [0, 0], t: "x".repeat(80), c: "white", s: 24 });
    expect(long).toBeLessThanOrEqual(700);
    expect(short).toBeGreaterThanOrEqual(100); // even a tiny stroke is visibly drawn
    expect(text).toBeLessThanOrEqual(900);
    expect(durationMs({ k: "line", p: [0, 0, 1000, 600], c: "orange", w: 3 }, 3)).toBeLessThan(long);
  });
});
