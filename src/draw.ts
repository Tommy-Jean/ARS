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

/** Rounded rectangle outline, starting top-left after the corner, going clockwise. */
export function roundRectPoints(x: number, y: number, w: number, h: number, r: number): Pt[] {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  const pts: Pt[] = [];
  const arc = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (i / 6) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  arc(x + w - r, y + r, -Math.PI / 2);
  arc(x + w - r, y + h - r, 0);
  arc(x + r, y + h - r, Math.PI / 2);
  arc(x + r, y + r, Math.PI);
  pts.push(pts[0]);
  return pts;
}

/** How long the pen takes for one command (natural pace). Rich components take longer, but each
 *  stays brisk: drawing should finish well before the sentence does. */
export function durationMs(c: DrawCmd, speedup = 1): number {
  let ms: number;
  let cap = 700;
  switch (c.k) {
    case "text": ms = 50 + c.t.length * 16; break;
    case "box": ms = 80 + polylineLength(shapePoints(c)) * 0.25 + c.t.length * 10; break;
    case "clear": ms = 120; break;
    case "graph": ms = 150 + c.nodes.length * 110 + c.edges.length * 70; cap = 2400; break;
    case "icon": ms = 260; break;
    case "math": ms = 380; cap = 900; break;
    case "plot": ms = 400 + c.fns.length * 350; cap = 1800; break;
    case "bars": ms = 200 + c.data.length * 90; cap = 1500; break;
    case "sim": ms = 350; break;
    case "scene3d": ms = 300 + c.objects.length * 90; cap = 2600; break;
    case "svg": ms = 1500; cap = 2200; break;
    default: ms = 70 + polylineLength(shapePoints(c)) * 0.35;
  }
  return Math.round(Math.min(cap, Math.max(100, ms)) / Math.max(1, speedup));
}

/**
 * Durations for a batch of shapes spoken over `budgetMs` (the sentence's length). The pen
 * finishes in the first ~60% of the sentence so the picture is there while it's being
 * explained; it never slows below 2x its natural pace or speeds above 60 ms per shape.
 */
export function planBatch(cmds: DrawCmd[], budgetMs: number): number[] {
  const base = cmds.map((c) => durationMs(c));
  const sum = base.reduce((a, b) => a + b, 0) || 1;
  const k = Math.min(2, (budgetMs * 0.6) / sum);
  return base.map((d) => Math.max(60, Math.round(d * k)));
}
