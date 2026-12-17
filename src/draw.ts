import type { DrawCmd, Pt } from "./protocol";

export function polylineLength(pts: Pt[]): number {
  let n = 0;
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return n;
}

/** The first `frac` (0..1) of a polyline, by length. */
export function partialPolyline(pts: Pt[], frac: number): Pt[] {
  if (frac >= 1) return pts.slice();
  const target = polylineLength(pts) * Math.max(0, frac);
  const out: Pt[] = [pts[0]];
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (run + seg >= target) {
      const f = seg ? (target - run) / seg : 0;
      if (f > 0) out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]);
      return out;
    }
    run += seg;
    out.push(pts[i]);
  }
  return out;
}

/** The stroke a shape is drawn along (the pen follows these points). */
export function shapePoints(c: DrawCmd): Pt[] {
  switch (c.k) {
    case "line":
    case "arrow":
      return [[c.p[0], c.p[1]], [c.p[2], c.p[3]]];
    case "rect":
    case "box": {
      const [x, y, w, h] = c.p;
      return [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
    }
    case "circle": {
      const [cx, cy, r] = c.p;
      const n = Math.max(24, Math.min(96, Math.round(r / 2)));
      return Array.from({ length: n + 1 }, (_, i) => {
        const a = (i / n) * Math.PI * 2;
        return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as Pt;
      });
    }
    case "curve": {
      const [x1, y1, cx, cy, x2, y2] = c.p;
      return Array.from({ length: 25 }, (_, i) => {
        const t = i / 24;
        const u = 1 - t;
        return [u * u * x1 + 2 * u * t * cx + t * t * x2, u * u * y1 + 2 * u * t * cy + t * t * y2] as Pt;
      });
    }
    case "path":
      return c.d;
    default:
      return [];
  }
}

/** How long the pen takes. Faster when a backlog builds up, so drawing keeps pace with speech. */
export function durationMs(c: DrawCmd, speedup = 1): number {
  let ms: number;
  if (c.k === "text") ms = 70 + c.t.length * 28;
  else if (c.k === "box") ms = 90 + polylineLength(shapePoints(c)) * 0.4 + c.t.length * 18;
  else if (c.k === "clear") ms = 160;
  else ms = 90 + polylineLength(shapePoints(c)) * 0.55;
  return Math.round(Math.min(900, Math.max(120, ms)) / Math.max(1, speedup));
}

/**
 * Durations for a batch of shapes that should take about `budgetMs` in total (the time
 * the matching sentence is spoken). Keeps each shape's natural proportion, never
 * slower than 8x its natural pace or faster than 60 ms per shape.
 */
export function planBatch(cmds: DrawCmd[], budgetMs: number): number[] {
  const base = cmds.map((c) => durationMs(c));
  const sum = base.reduce((a, b) => a + b, 0) || 1;
  const k = Math.min(8, (budgetMs * 0.92) / sum);
  return base.map((d) => Math.max(60, Math.round(d * k)));
}
