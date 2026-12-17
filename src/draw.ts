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
    case "rect": {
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
  else if (c.k === "clear") ms = 160;
  else ms = 90 + polylineLength(shapePoints(c)) * 0.55;
  return Math.round(Math.min(900, Math.max(120, ms)) / Math.max(1, speedup));
}
