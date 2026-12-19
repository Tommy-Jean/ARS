// The line protocol the model streams. One command per line:
//   TITLE <text>      SAY <sentence>      DRAW <json>      PAGE <title>
// Everything is treated as untrusted: drawings are clamped and whitelisted, and
// rendered on a canvas (no HTML or SVG from the model ever reaches the page).

import { parseQuiz, type QuizCmd } from "./quiz";
import { bounded3, groupId, parseGroups, parseRepeat, parseSections, type Group3, type Repeat3, type Section3 } from "./motion3d";

export const BOARD_W = 1000;
export const BOARD_H = 600;
export const COLORS = ["orange", "amber", "red", "blue", "green", "white", "dim"] as const;
export type Color = (typeof COLORS)[number];
export type Pt = [number, number];

type Dash = { dash?: true };
export type Area = [number, number, number, number];
export type GraphNode = { id: string; t: string; c: Color; icon?: string };
export type GraphEdge = { from: string; to: string; t?: string };
export type V3 = [number, number, number];
export const ENGINE_PHASES = ["intake", "compression", "power", "exhaust"] as const;
export type EnginePhase = typeof ENGINE_PHASES[number];
export type Finish = "matte" | "metal" | "gloss" | "glass";
export type SimulationCmd =
  | { k: "sim"; preset: "engine"; area: Area; phase: EnginePhase | "cycle" }
  | { k: "sim"; preset: "pendulum"; area: Area; length: number; gravity: number };
/** Ready-made parts the 3D renderer builds in detail (parts3d.ts). */
export const PART_NAMES = ["gear", "piston", "conrod", "crankshaft", "valve", "propeller", "fan", "turbine", "wing", "wheel", "bolt", "nozzle", "tank", "battery", "motor", "magnet", "lens", "coil", "pipe"] as const;
export type PartName = (typeof PART_NAMES)[number];
export type PartMove = "spin" | "pump" | "swing";
export type Obj3 = {
  name?: PartName; n?: number; len?: number; s?: number; move?: PartMove; amp?: number;
  type: "part" | "sphere" | "ellipsoid" | "box" | "cylinder" | "cone" | "torus" | "bond" | "arrow" | "line" | "orbit" | "helix" | "surface" | "label" | "plane" | "tube" | "loft" | "sweep" | "flow";
  c: Color;
  finish?: Finish; inner?: number; arc?: number; hex?: string; group?: string; repeat?: Repeat3; sections?: Section3[]; count?: number; period?: number;
  p?: V3; r?: number; h?: number; size?: V3; tube?: number; from?: V3; to?: V3; pts?: V3[]; turns?: number;
  f?: string; x?: [number, number]; y?: [number, number]; t?: string; opacity?: number; wire?: boolean; rot?: V3;
};
export type ScreenMark = { k: "screen"; shape: "circle" | "arrow"; p: Area; c: Color; id?: string };
export type Cmd =
  | QuizCmd
  | ScreenMark
  | { k: "focus"; box: 1 | 2 | 3 }
  | SimulationCmd
  | { k: "title"; t: string }
  | { k: "keep" }
  | { k: "scene3d"; area: Area; objects: Obj3[]; groups?: Group3[]; camera?: V3; spin: boolean; replace?: true }
  | { k: "svg"; area: Area; svg: string }
  | { k: "say"; t: string }
  | { k: "page"; t: string }
  | { k: "zoom"; t: string }
  | { k: "back" }
  | { k: "note"; t: string }
  | { k: "model"; t: string }
  | { k: "open"; url: string }
  | { k: "list"; path: string }
  | { k: "read"; path: string }
  | { k: "resume"; n: number }
  | { k: "pages"; from: number; to: number }
  | { k: "create"; path: string; text: string }
  | { k: "mkdir"; path: string }
  | { k: "change"; path: string; text: string; append: boolean }
  | { k: "delete"; path: string }
  | { k: "graph"; area: Area; dir: "LR" | "TB"; nodes: GraphNode[]; edges: GraphEdge[] }
  | { k: "icon"; n: string; p: Pt; s: number; c: Color; t?: string }
  | { k: "math"; tex: string; p: Pt; s: number; c: Color }
  | { k: "plot"; area: Area; x: [number, number]; y: [number, number]; fns: { f: string; c: Color; t: string }[]; xl: string; yl: string }
  | { k: "bars"; area: Area; data: [string, number][]; c: Color; unit: string }
  | ({ k: "line" | "arrow"; p: [number, number, number, number]; c: Color; w: number } & Dash)
  | ({ k: "rect"; p: [number, number, number, number]; c: Color; w: number; fill?: true } & Dash)
  | ({ k: "box"; p: [number, number, number, number]; t: string; c: Color; w: number; s: number; fill?: true } & Dash)
  | ({ k: "circle"; p: [number, number, number]; c: Color; w: number; fill?: true } & Dash)
  | ({ k: "curve"; p: [number, number, number, number, number, number]; c: Color; w: number; head?: true } & Dash)
  | { k: "path"; d: Pt[]; c: Color; w: number }
  | { k: "text"; p: Pt; t: string; c: Color; s: number }
  | { k: "erase"; id: string }
  | { k: "clear" };

/** Commands that are not drawn but steer the session. */
export type SceneCmd = Extract<Cmd, { k: "page" } | { k: "zoom" } | { k: "back" } | { k: "focus" }>;
/** Commands that act outside the windows (open a site, read a shared folder) or open window 2. */
export type ActionCmd = Extract<Cmd, { k: "model" } | { k: "open" } | { k: "list" } | { k: "read" } | { k: "resume" } | { k: "pages" } | { k: "create" } | { k: "mkdir" } | { k: "change" } | { k: "delete" } | { k: "quiz" }>;
/** A drawing. `id` names it, so speech can point at it and a later DRAW with the same id replaces it. */
export type DrawCmd = Exclude<Cmd, { k: "title" } | { k: "keep" } | { k: "say" } | { k: "note" } | SceneCmd | ActionCmd> & { id?: string };
/** A drawing's name: short, letters, digits, - and _. */
export const DRAW_ID = /^[a-z0-9][a-z0-9_-]{0,23}$/i;
/** Speech markers: "{fan}" in a SAY line means "point at the drawing called fan now". */
const MARKER = /\{([a-z0-9][a-z0-9_-]{0,23})\}/gi;
/** A SAY line without its markers, plus where each marker sits (0..1 along the sentence). */
export function splitMarkers(say: string): { text: string; marks: { id: string; at: number }[] } {
  const raw: { id: string; pos: number }[] = [];
  let text = "";
  let last = 0;
  for (const m of say.matchAll(MARKER)) {
    text += say.slice(last, m.index);
    raw.push({ id: m[1].toLowerCase(), pos: text.length });
    last = (m.index ?? 0) + m[0].length;
  }
  text = (text + say.slice(last)).replace(/\s{2,}/g, " ").trim();
  const n = Math.max(1, text.length);
  return { text, marks: raw.map((r) => ({ id: r.id, at: Math.min(1, r.pos / n) })) };
}
export const isAction = (c: Cmd): c is ActionCmd => c.k === "model" || c.k === "open" || c.k === "list" || c.k === "read" || c.k === "resume" || c.k === "pages" || c.k === "create" || c.k === "mkdir" || c.k === "change" || c.k === "delete" || c.k === "quiz";

export const isScene = (c: Cmd): c is SceneCmd => c.k === "page" || c.k === "zoom" || c.k === "back" || c.k === "focus";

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
/** An http(s) address without credentials, normalised; anything else is refused. */
export function webUrl(raw: string): string | null {
  const t = raw.trim().replace(/^<|>$/g, "");
  if (t.length > 2000) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || !u.hostname.includes(".")) return null;
    return u.href;
  } catch {
    return null;
  }
}
/** A plain path (Rust decides whether it's inside a shared folder). */
function localPath(raw: string): string | null {
  const t = raw.trim().replace(/^["']|["']$/g, "");
  return t && t.length <= 1000 && !/[\u0000-\u001f]/.test(t) ? t : null;
}
const width = (v: unknown) => num(v, 1, 12, 3);
const clean = (s: unknown, max: number) =>
  typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";

export function parseLine(line: string): Cmd | null {
  const m = /^\s*(TITLE|SAY|DRAW|PAGE|ZOOM|FOCUS|BACK|NOTE|KEEP|MODEL|OPEN|LIST|READ|RESUME|PAGES|CREATE|MKDIR|CHANGE|DELETE|QUIZ)\b\s*:?\s*(.*)$/i.exec(line);
  if (!m) return null;
  const kind = m[1].toUpperCase();
  let rest = m[2].trim();
  if (kind === "TITLE") return rest ? { k: "title", t: clean(rest, 120) } : null;
  if (kind === "PAGE") return { k: "page", t: clean(rest, 120) };
  if (kind === "ZOOM") return { k: "zoom", t: clean(rest, 120) };
  if (kind === "FOCUS") return /^[123]$/.test(rest) ? { k: "focus", box: Number(rest) as 1 | 2 | 3 } : null;
  if (kind === "BACK") return { k: "back" };
  if (kind === "KEEP") return { k: "keep" };
  if (kind === "NOTE") return rest ? { k: "note", t: clean(rest, 200) } : null;
  if (kind === "SAY") return rest ? { k: "say", t: clean(rest, 600) } : null;
  if (kind === "QUIZ") return parseQuiz(rest);
  if (kind === "MODEL") return { k: "model", t: clean(rest, 120) || "3D model" };
  if (kind === "OPEN") {
    const url = webUrl(rest);
    return url ? { k: "open", url } : null;
  }
  if (kind === "MKDIR" || kind === "DELETE") {
    const path = localPath(rest);
    return path ? (kind === "MKDIR" ? { k: "mkdir", path } : { k: "delete", path }) : null;
  }
  if (kind === "CREATE" || kind === "CHANGE") {
    try {
      const v = JSON.parse(rest) as Record<string, unknown>;
      const path = typeof v.path === "string" ? localPath(v.path) : null;
      const text = typeof v.text === "string" ? v.text.slice(0, 1_000_000) : null;
      if (!path || text === null) return null;
      return kind === "CREATE" ? { k: "create", path, text } : { k: "change", path, text, append: v.mode === "append" };
    } catch {
      return null;
    }
  }
  if (kind === "PAGES") {
    const m2 = /^(\d{1,4})(?:\s*(?:-|to|–)\s*(\d{1,4}))?$/.exec(rest);
    return m2 ? { k: "pages", from: Number(m2[1]), to: Number(m2[2] ?? m2[1]) } : null;
  }
  if (kind === "RESUME") return /^\d{1,2}$/.test(rest) ? { k: "resume", n: Number(rest) } : null;
  if (kind === "LIST" || kind === "READ") {
    const path = localPath(rest);
    return path ? { k: kind === "LIST" ? "list" : "read", path } : null;
  }

  // A name after the JSON ("DRAW {...} #flow", copied from how windows are described): its id.
  let tailId: string | undefined;
  const tail = /\}\s*#([A-Za-z][\w-]{0,30})\s*$/.exec(rest);
  if (tail) { tailId = tail[1]; rest = rest.slice(0, tail.index + 1); }
  let o: Record<string, unknown>;
  try {
    const v = JSON.parse(rest);
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    o = v as Record<string, unknown>;
    if (tailId && typeof o.id !== "string") o.id = tailId;
  } catch {
    return null;
  }
  const cmd = parseDraw(o);
  if (cmd && typeof o.id === "string" && DRAW_ID.test(o.id.trim())) (cmd as DrawCmd | ScreenMark).id = o.id.trim().toLowerCase();
  return cmd;
}

function parseDraw(o: Record<string, unknown>): Cmd | null {
  const p = Array.isArray(o.p) ? (o.p as unknown[]) : [];
  const fill = o.fill === true ? { fill: true as const } : {};
  const dash = o.dash === true ? { dash: true as const } : {};
  switch (o.k) {
    case "screen": {
      // A box around something on the screen (Tommy's log 2026-12-19: Wikipedia page) is drawn as a
      // circle around it: the overlay draws circles and arrows only.
      if ((o.shape === "rect" || o.shape === "box") && p.length === 4 && p.every(v => typeof v === "number" && Number.isFinite(v))) {
        const [x, y, w, h] = p as number[];
        const cx = x + w / 2, cy = y + h / 2, rw = Math.min(1000, Math.max(10, w * 1.25)), rh = Math.min(1000, Math.max(10, h * 1.35));
        const nx = Math.min(Math.max(0, cx - rw / 2), 1000 - rw), ny = Math.min(Math.max(0, cy - rh / 2), 1000 - rh);
        return { k: "screen", shape: "circle", p: [Math.round(nx), Math.round(ny), Math.round(rw), Math.round(rh)], c: color(o.c, "orange") };
      }
      if (o.shape !== "circle" && o.shape !== "arrow") return null;
      if (p.length !== 4 || !p.every(v => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1000)) return null;
      const a = p as Area;
      if (o.shape === "circle" && (a[2] < 5 || a[3] < 5 || a[0] + a[2] > 1000 || a[1] + a[3] > 1000)) return null;
      return {k:"screen",shape:o.shape,p:a,c:color(o.c,"orange")};
    }
    case "flow": {
      // A 3D-only kind used on a flat board (Tommy's log 2026-12-19): draw it as a flowing arrow
      // along its points rather than throwing the drawing away.
      const pts = (Array.isArray(o.pts) ? (o.pts as unknown[]) : []).filter(
        (q): q is [number, number] => Array.isArray(q) && typeof q[0] === "number" && typeof q[1] === "number" && Number.isFinite(q[0]) && Number.isFinite(q[1]));
      if (pts.length < 2) return null;
      const c = color(o.c, "blue");
      if (pts.length === 2) return { k: "arrow", p: [X(pts[0][0]), Y(pts[0][1]), X(pts[1][0]), Y(pts[1][1])], c, w: width(o.w), dash: true };
      const [a0, m, z] = [pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]];
      return { k: "curve", p: [X(a0[0]), Y(a0[1]), X(m[0]), Y(m[1]), X(z[0]), Y(z[1])], c, w: width(o.w), head: true, dash: true };
    }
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
    case "graph":
      return parseGraph(o);
    case "sim": {
      const area = parseArea(o.area);
      if (!area || area[2] < 480 || area[3] < 300 || area[0] < 0 || area[1] < 0 || area[0] + area[2] > BOARD_W || area[1] + area[3] > BOARD_H) return null;
      if (o.preset === "engine") {
        const phase = o.phase ?? "cycle";
        if (phase !== "cycle" && !ENGINE_PHASES.includes(phase as EnginePhase)) return null;
        return { k: "sim", preset: "engine", area, phase: phase as EnginePhase | "cycle" };
      }
      if (o.preset === "pendulum") return { k: "sim", preset: "pendulum", area, length: num(o.length, 0.5, 3, 1.5), gravity: num(o.gravity, 1.6, 20, 9.8) };
      return null;
    }
    case "scene3d":
      return parseScene3d(o);
    case "svg": {
      const area = parseArea(o.area);
      const svg = typeof o.svg === "string" ? o.svg.trim() : "";
      if (!area || !/^<svg[\s>]/i.test(svg) || svg.length > 20000) return null;
      return { k: "svg", area, svg };
    }
    case "icon": {
      const n = typeof o.n === "string" ? o.n.trim().toLowerCase() : "";
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(n) || n.length > 40 || p.length < 2) return null;
      const t = clean(o.t, 40);
      return { k: "icon", n, p: [X(p[0]), Y(p[1])], s: num(o.s, 24, 160, 64), c: color(o.c, "orange"), ...(t ? { t } : {}) };
    }
    case "math": {
      const tex = typeof o.tex === "string" ? o.tex.trim().slice(0, 240) : "";
      if (!tex || p.length < 2) return null;
      return { k: "math", tex, p: [X(p[0]), Y(p[1])], s: num(o.s, 16, 72, 34), c: color(o.c, "white") };
    }
    case "plot": {
      const area = parseArea(o.area);
      const xr = range(o.x);
      const yr = range(o.y);
      const fns = (Array.isArray(o.fns) ? (o.fns as unknown[]) : [])
        .filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
        .map((f) => ({ f: typeof f.f === "string" ? f.f.slice(0, 100) : "", c: color(f.c, "blue"), t: clean(f.t, 30) }))
        .filter((f) => f.f.trim())
        .slice(0, 4);
      if (!area || !xr || !yr || !fns.length) return null;
      return { k: "plot", area, x: xr, y: yr, fns, xl: clean(o.xl, 30), yl: clean(o.yl, 30) };
    }
    case "bars": {
      const area = parseArea(o.area);
      const data = (Array.isArray(o.data) ? (o.data as unknown[]) : [])
        .filter((d): d is [unknown, unknown] => Array.isArray(d) && d.length >= 2 && typeof d[1] === "number" && Number.isFinite(d[1]))
        .map((d) => [clean(d[0], 24), d[1] as number] as [string, number])
        .slice(0, 12);
      if (!area || !data.length) return null;
      return { k: "bars", area, data, c: color(o.c, "orange"), unit: clean(o.unit, 12) };
    }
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
    case "erase":
      return typeof o.id === "string" && DRAW_ID.test(o.id.trim()) ? { k: "erase", id: o.id.trim().toLowerCase() } : null;
    default:
      return null;
  }
}

function parseArea(v: unknown): Area | null {
  if (!Array.isArray(v) || v.length < 4) return null;
  const a: Area = [X(v[0]), Y(v[1]), num(v[2], 0, BOARD_W), num(v[3], 0, BOARD_H)];
  return a[2] >= 40 && a[3] >= 40 ? a : null;
}

function range(v: unknown): [number, number] | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const [a, b] = v;
  if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
  return [a, b];
}

function parseGraph(o: Record<string, unknown>): Cmd | null {
  const area = parseArea(o.area);
  const nodes: GraphNode[] = [];
  const seen = new Set<string>();
  for (const n of Array.isArray(o.nodes) ? (o.nodes as unknown[]) : []) {
    if (!n || typeof n !== "object") continue;
    const r = n as Record<string, unknown>;
    const id = clean(r.id, 24);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const icon = typeof r.icon === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.icon) ? r.icon : undefined;
    nodes.push({ id, t: clean(r.t, 40) || id, c: color(r.c, "orange"), ...(icon ? { icon } : {}) });
    if (nodes.length === 14) break;
  }
  const edges: GraphEdge[] = [];
  for (const e of Array.isArray(o.edges) ? (o.edges as unknown[]) : []) {
    if (!Array.isArray(e) || e.length < 2) continue;
    const from = clean(e[0], 24);
    const to = clean(e[1], 24);
    if (!seen.has(from) || !seen.has(to)) continue;
    const t = clean(e[2], 40);
    edges.push({ from, to, ...(t ? { t } : {}) });
    if (edges.length === 24) break;
  }
  if (!area || !nodes.length) return null;
  return { k: "graph", area, dir: o.dir === "TB" ? "TB" : "LR", nodes, edges };
}

const TYPES3 = new Set(["part", "sphere", "ellipsoid", "box", "cylinder", "cone", "torus", "bond", "arrow", "line", "orbit", "helix", "surface", "label", "plane", "tube", "loft", "sweep", "flow"]);
const c3 = (v: unknown) => bounded3(v, -50, 50, 0);
const v3 = (v: unknown): V3 | undefined => (Array.isArray(v) && v.length >= 3 ? [c3(v[0]), c3(v[1]), c3(v[2])] : undefined);

function parseScene3d(o: Record<string, unknown>): Cmd | null {
  const area = parseArea(o.area);
  const objects: Obj3[] = [];
  const groups = parseGroups(o.groups), ids = new Set(groups.map(g => g.id));
  let expanded = 0;
  for (const raw of Array.isArray(o.objects) ? (o.objects as unknown[]).slice(0, 120) : []) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.type !== "string" || !TYPES3.has(r.type)) continue;
    const ob: Obj3 = { type: r.type as Obj3["type"], c: color(r.c, r.type === "part" ? "amber" : "orange") };
    if (r.type === "part") {
      if (!PART_NAMES.includes(r.name as PartName)) continue;
      ob.name = r.name as PartName;
      if (typeof r.n === "number") ob.n = Math.round(num(r.n, 1, 48));
      if (typeof r.len === "number") ob.len = bounded3(r.len, 0.05, 30);
      if (typeof r.amp === "number") ob.amp = bounded3(r.amp, 0.05, 10);
      if (typeof r.period === "number") ob.period = bounded3(r.period, 0.25, 60);
      ob.s = bounded3(r.s, 0.05, 20, 1);
      if (r.move === "spin" || r.move === "pump" || r.move === "swing") ob.move = r.move;
    }
    if (typeof r.hex === "string" && /^#[0-9a-f]{6}$/i.test(r.hex)) ob.hex = r.hex;
    const group = groupId(r.group);
    if (r.group !== undefined && (!group || !ids.has(group))) continue;
    if (group) ob.group = group;
    const p = v3(r.p);
    if (p) ob.p = p;
    if (typeof r.r === "number") ob.r = bounded3(r.r, 0.01, 30);
    if (typeof r.h === "number") ob.h = bounded3(r.h, 0.01, 60);
    if (typeof r.tube === "number") ob.tube = bounded3(r.tube, 0.01, 10);
    if (typeof r.turns === "number") ob.turns = num(r.turns, 0.25, 20);
    if (typeof r.opacity === "number") ob.opacity = num(r.opacity, 0.1, 1);
    if (r.wire === true) ob.wire = true;
    const size = v3(r.size);
    if (size) ob.size = size.map((x) => Math.max(0.01, Math.abs(x))) as V3;
    if (r.type === "ellipsoid" && !size) continue;
    if (["matte", "metal", "gloss", "glass"].includes(r.finish as string)) ob.finish = r.finish as Finish;
    if (ob.type === "tube") {
      ob.r = Math.max(0.1, ob.r ?? 1);
      ob.inner = Math.min(ob.r * 0.95, num(r.inner, 0.01, 30, ob.r * 0.72));
      ob.arc = num(r.arc, 30, 360, 360);
    }
    const from = v3(r.from);
    const to = v3(r.to);
    if (from) ob.from = from;
    if (to) ob.to = to;
    const rot = Array.isArray(r.rot) && r.rot.length >= 3 ? (r.rot.slice(0, 3).map((x) => num(x, -360, 360)) as V3) : undefined;
    if (rot) ob.rot = rot;
    if (Array.isArray(r.pts)) ob.pts = (r.pts as unknown[]).slice(0, 200).map(v3).filter((x): x is V3 => !!x);
    if (typeof r.t === "string") ob.t = clean(r.t, 40);
    if (r.type === "surface") {
      ob.f = typeof r.f === "string" ? r.f.slice(0, 100) : "";
      const xr = range(r.x);
      const yr = range(r.y);
      if (!ob.f || !xr || !yr) continue;
      ob.x = xr;
      ob.y = yr;
    }
    if ((r.type === "bond" || r.type === "arrow") && (!ob.from || !ob.to)) continue;
    if (r.type === "line" && (!ob.pts || ob.pts.length < 2)) continue;
    if (r.type === "label" && !ob.t) continue;
    if (r.type === "loft") {
      const sections = parseSections(r.sections); if (!sections) continue;
      ob.sections = sections;
    }
    if (r.type === "part" && r.name === "pipe" && (!ob.pts || ob.pts.length < 2 || ob.pts.length > 32)) continue;
    if (r.type === "sweep" || r.type === "flow") {
      if (!ob.pts || ob.pts.length < 2 || ob.pts.length > 32 || ob.pts.every(p=>p.every((n,i)=>n===ob.pts![0][i]))) continue;
      if (r.type === "flow") {
        ob.r = bounded3(r.r,.02,.3,.065); ob.count = Math.round(bounded3(r.count,2,32,12));
        ob.period = bounded3(r.period,.25,60,3);
      } else ob.r = bounded3(r.r,.01,5,.1);
    }
    const repeat = r.type==="flow" || r.type==="label" || r.type==="surface" ? undefined : parseRepeat(r.repeat);
    if (repeat) ob.repeat = repeat;
    const cost = ob.count ?? ob.repeat?.count ?? 1;
    if (expanded+cost>160) continue;
    expanded+=cost;
    objects.push(ob);
    if (objects.length === 60) break;
  }
  if (!area || !objects.length) return null;
  const camera = v3(o.camera);
  return { k: "scene3d", area, objects, ...(camera ? { camera } : {}), ...(groups.length ? { groups } : {}), spin: o.spin !== false, ...(o.replace === true ? { replace: true as const } : {}) };
}
