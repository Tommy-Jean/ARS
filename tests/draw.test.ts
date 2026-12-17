import { describe, expect, it } from "vitest";
import { durationMs, partialPolyline, polylineLength, shapePoints } from "../src/draw";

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
    const circle = shapePoints({ k: "circle", p: [0, 0, 10], c: "mint", w: 3 });
    expect(circle[0][0]).toBeCloseTo(10);
    expect(circle.at(-1)![0]).toBeCloseTo(10);
  });

  it("draws fast enough to keep up with speech: every stroke under a second", () => {
    const long = durationMs({ k: "line", p: [0, 0, 1000, 600], c: "mint", w: 3 });
    const short = durationMs({ k: "line", p: [0, 0, 5, 0], c: "mint", w: 3 });
    const text = durationMs({ k: "text", p: [0, 0], t: "x".repeat(80), c: "white", s: 24 });
    expect(long).toBeLessThanOrEqual(900);
    expect(short).toBeGreaterThanOrEqual(120);
    expect(text).toBeLessThanOrEqual(900);
    expect(durationMs({ k: "line", p: [0, 0, 1000, 600], c: "mint", w: 3 }, 3)).toBeLessThan(long);
  });
});
