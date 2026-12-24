// One rule for text on every screen (Tommy, 2026-12-23: "the text is too small ... on 4k screens").
// Sizes are measured against the screen, not in fixed pixels: text is never smaller than about 1.4% of
// the screen's height. A 4K screen at 200% reports 1920x1080, at 100% it reports 3840x2160: both get
// the same size to the eye. Windows follow the same idea in Rust (box_size in lib.rs).

/** How much bigger than on a 1080p-sized desktop everything should be (never smaller than 1). */
export function uiScale(w: number, h: number): number {
  const long = Math.max(w, h), short = Math.min(w, h);
  const u = Math.min(long / 1920, short / 1080);
  return Number.isFinite(u) ? Math.max(1, Math.min(3, u)) : 1;
}

/** Smallest comfortable text in a drawing, in CSS pixels on a 1080p-sized desktop. */
export const READABLE_PX = 15;
/** Never grow a text by more than this: the model placed things around the size it asked for. */
const MAX_GROWTH = 1.5;

/**
 * The size to draw a text at, in board units. `k` = CSS pixels per board unit, `u` = uiScale,
 * `width` = the text's width at `size`, `room` = how wide it may get.
 */
export function readableSize(size: number, k: number, u: number, width = 0, room = Infinity): number {
  const want = Math.min(Math.max(size, (READABLE_PX * u) / Math.max(k, 0.01)), size * MAX_GROWTH);
  if (!width || width * (want / size) <= room) return want;
  return Math.max(size, size * (room / width)); // it would run off: grow only as far as it fits
}

/** Split a label into short lines at spaces. */
export function wrapLabel(t: string, max: number): string[] {
  const out: string[] = [];
  for (const w of t.split(/\s+/).filter(Boolean)) {
    const last = out[out.length - 1];
    if (last !== undefined && last.length + 1 + w.length <= max) out[out.length - 1] = `${last} ${w}`;
    else out.push(w);
  }
  return out.length ? out : [t];
}

/** Set --u on the page (CSS sizes use calc(14px * var(--u))). */
export function applyUiScale(): number {
  const u = uiScale(screen.width, screen.height);
  document.documentElement.style.setProperty("--u", String(u));
  return u;
}
