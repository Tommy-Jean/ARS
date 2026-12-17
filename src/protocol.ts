// The line protocol the model streams. One command per line:
//   TITLE <text>      SAY <sentence>      DRAW <json>      PAGE <title>
// Everything is treated as untrusted: drawings are clamped and whitelisted, and
// rendered on a canvas (no HTML or SVG from the model ever reaches the page).

export const BOARD_W = 1000;
export const BOARD_H = 600;
export const COLORS = ["orange", "amber", "red", "blue", "green", "white", "dim"] as const;
export type Color = (typeof COLORS)[number];
export type Pt = [number, number];

type Dash = { dash?: true };
export type Cmd =
  | { k: "title"; t: string }
  | { k: "say"; t: string }
  | { k: "page"; t: string }
  | ({ k: "line" | "arrow"; p: [number, number, number, number]; c: Color; w: number } & Dash)
  | ({ k: "rect"; p: [number, number, number, number]; c: Color; w: number; fill?: true } & Dash)
  | ({ k: "box"; p: [number, number, number, number]; t: string; c: Color; w: number; s: number; fill?: true } & Dash)
  | ({ k: "circle"; p: [number, number, number]; c: Color; w: number; fill?: true } & Dash)
  | ({ k: "curve"; p: [number, number, number, number, number, number]; c: Color; w: number; head?: true } & Dash)
  | { k: "path"; d: Pt[]; c: Color; w: number }
  | { k: "text"; p: Pt; t: string; c: Color; s: number }
  | { k: "clear" };

export type DrawCmd = Exclude<Cmd, { k: "title" } | { k: "say" } | { k: "page" }>;

/** Collects streamed text and hands back complete lines only. */
export class LineSplitter {
  private buf = "";
  push(chunk: string): string[] {
    this.buf += chunk;
    const parts = this.buf.split("\n");
    this.buf = parts.pop() ?? "";
    return parts.map((l) => l.replace(/\r$/, "")).filter((l) => l.trim() !== "");
  }
  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = "";
    return rest ? [rest] : [];
  }
}

const num = (v: unknown, lo: number, hi: number, dflt = 0): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : dflt;
  return Math.round(Math.min(hi, Math.max(lo, n)) * 10) / 10;
};
const X = (v: unknown) => num(v, -50, BOARD_W + 50);
const Y = (v: unknown) => num(v, -50, BOARD_H + 50);
const color = (v: unknown, dflt: Color): Color => (COLORS.includes(v as Color) ? (v as Color) : dflt);
const width = (v: unknown) => num(v, 1, 12, 3);
const clean = (s: unknown, max: number) =>
  typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";

export function parseLine(line: string): Cmd | null {
  const m = /^\s*(TITLE|SAY|DRAW|PAGE)\s*:?\s*(.*)$/i.exec(line);
  if (!m) return null;
  const kind = m[1].toUpperCase();
  const rest = m[2].trim();
  if (kind === "TITLE") return rest ? { k: "title", t: clean(rest, 120) } : null;
  if (kind === "PAGE") return { k: "page", t: clean(rest, 120) };
  if (kind === "SAY") return rest ? { k: "say", t: clean(rest, 600) } : null;

  let o: Record<string, unknown>;
  try {
    const v = JSON.parse(rest);
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    o = v as Record<string, unknown>;
  } catch {
    return null;
  }
  const p = Array.isArray(o.p) ? (o.p as unknown[]) : [];
  const fill = o.fill === true ? { fill: true as const } : {};
  const dash = o.dash === true ? { dash: true as const } : {};
  switch (o.k) {
    case "line":
    case "arrow":
      if (p.length < 4) return null;
      return { k: o.k, p: [X(p[0]), Y(p[1]), X(p[2]), Y(p[3])], c: color(o.c, "orange"), w: width(o.w), ...dash };
    case "rect":
      if (p.length < 4) return null;
      return { k: "rect", p: [X(p[0]), Y(p[1]), num(p[2], 0, BOARD_W), num(p[3], 0, BOARD_H)], c: color(o.c, "blue"), w: width(o.w), ...fill, ...dash };
    case "box":
      if (p.length < 4) return null;
      return {
        k: "box", p: [X(p[0]), Y(p[1]), num(p[2], 0, BOARD_W), num(p[3], 0, BOARD_H)], t: clean(o.t, 80),
        c: color(o.c, "orange"), w: width(o.w), s: num(o.s, 12, 48, 22), ...fill, ...dash,
      };
    case "circle":
      if (p.length < 3) return null;
      return { k: "circle", p: [X(p[0]), Y(p[1]), num(p[2], 1, BOARD_H)], c: color(o.c, "amber"), w: width(o.w), ...fill, ...dash };
    case "curve":
      if (p.length < 6) return null;
      return {
        k: "curve", p: [X(p[0]), Y(p[1]), X(p[2]), Y(p[3]), X(p[4]), Y(p[5])], c: color(o.c, "orange"), w: width(o.w),
        ...(o.head === true ? { head: true as const } : {}), ...dash,
      };
    case "page":
      return { k: "page", t: clean(o.t, 120) } as Cmd;
    case "path": {
      const d = (Array.isArray(o.d) ? (o.d as unknown[]) : [])
        .filter((q): q is unknown[] => Array.isArray(q) && q.length >= 2)
        .slice(0, 300)
        .map((q) => [X(q[0]), Y(q[1])] as Pt);
      return d.length >= 2 ? { k: "path", d, c: color(o.c, "orange"), w: width(o.w) } : null;
    }
    case "text": {
      const t = clean(o.t, 80);
      if (!t || p.length < 2) return null;
      return { k: "text", p: [X(p[0]), Y(p[1])], t, c: color(o.c, "white"), s: num(o.s, 12, 64, 24) };
    }
    case "clear":
      return { k: "clear" };
    default:
      return null;
  }
}
