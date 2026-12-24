// An explanation box. Every command (a line, a whole diagram, a formula, a plotted graph)
// compiles to primitives: pen strokes, text, soft fills and images. The pen then draws those
// primitives in order across the time the matching sentence is spoken.
import { emit } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { icons } from "lucide";
import tex2svgUrl from "tex2svg-webworker/dist/tex2svg.js?url";
import { BOARD_H, BOARD_W, type Color, type DrawCmd, type SimulationCmd, type Pt } from "./protocol";
import { durationMs, partialPolyline, planBatch, polylineLength, roundRectPoints, shapePoints } from "./draw";
import { layoutGraph, NODE_ICON } from "./layout";
import { applyUiScale, readableSize } from "./readable";
import { samplePlot } from "./plot";
import { hideBoard, inApp } from "./bridge";
import { Scene3D } from "./scene3d";
import { Simulation3D } from "./simulation3d";
import { cleanSvg } from "./svgclean";
import { describeDraw } from "./describe";
import { initTestLog, tlog, tlogImage, tlogNow } from "./testlog";

const boardName = inApp() ? getCurrentWebviewWindow().label.replace(/^board$/, "window-1").replace(/^board-/, "window-") : "board";
initTestLog(boardName);

const INK: Record<Color, string> = {
  orange: "#ff9a2e", amber: "#ffc857", red: "#ff5a3c", blue: "#6cb6ff",
  green: "#7ddc8c", white: "#ffeedd", dim: "#8a6a50",
};
const FONT = '"Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, monospace';

// --- primitives --------------------------------------------------------------------------
type Prim = (
  | { t: "stroke"; pts: Pt[]; c: Color; w: number; dash?: boolean; head?: boolean; css?: string }
  | { t: "fill"; path: Pt[]; c: Color; alpha: number }
  | { t: "text"; x: number; y: number; s: string; c: Color; size: number; align?: CanvasTextAlign; bg?: boolean; /** sized to fit its box: never enlarged */ fixed?: boolean; /** widest it may get */ max?: number }
  | { t: "image"; img: CanvasImageSource; x: number; y: number; w: number; h: number; fade?: boolean }
  | { t: "simulation"; cmd: SimulationCmd; activated: boolean }
  | { t: "three"; s3: Scene3D; area: [number, number, number, number] }
) & { wt?: number };

const weight = (p: Prim): number =>
  p.wt ??
  (p.t === "stroke" ? Math.max(8, polylineLength(p.pts)) : p.t === "text" ? 10 + p.s.length * 9 : p.t === "image" ? p.w : p.t === "three" ? 600 : 0);

// --- SVG geometry, for icons: sample any SVG shape into polylines (one per sub-path) ------------
const svgNS = "http://www.w3.org/2000/svg";
const scratchSvg = document.createElementNS(svgNS, "svg");
scratchSvg.setAttribute("style", "position:absolute;width:0;height:0;visibility:hidden");
document.body.appendChild(scratchSvg);

function sampleShape(tag: string, attrs: Record<string, string>): Pt[][] {
  const subpaths: { tag: string; attrs: Record<string, string> }[] = [];
  if (tag === "path" && attrs.d) {
    // Split at each move-to so separate strokes don't get joined by stray lines.
    const parts = attrs.d.split(/(?=[Mm])/).filter((x) => x.trim());
    let prevEnd: Pt | null = null;
    for (const part of parts) {
      const d = /^m/.test(part) && prevEnd ? `M${prevEnd[0]} ${prevEnd[1]} ${part}` : part;
      subpaths.push({ tag: "path", attrs: { d } });
      const el = document.createElementNS(svgNS, "path");
      el.setAttribute("d", d);
      scratchSvg.appendChild(el);
      const len = el.getTotalLength();
      const end = el.getPointAtLength(len);
      prevEnd = [end.x, end.y];
      el.remove();
    }
  } else subpaths.push({ tag, attrs });
  const out: Pt[][] = [];
  for (const sp of subpaths) {
    const el = document.createElementNS(svgNS, sp.tag) as SVGGeometryElement;
    for (const [k, v] of Object.entries(sp.attrs)) el.setAttribute(k, v);
    scratchSvg.appendChild(el);
    try {
      const len = el.getTotalLength();
      const n = Math.max(6, Math.min(80, Math.ceil(len / 0.6)));
      const pts: Pt[] = [];
      for (let i = 0; i <= n; i++) {
        const q = el.getPointAtLength((len * i) / n);
        pts.push([q.x, q.y]);
      }
      if (pts.length >= 2) out.push(pts);
    } catch {
      /* not a drawable shape */
    }
    el.remove();
  }
  return out;
}

const pascal = (kebab: string) => kebab.replace(/(^|-)([a-z0-9])/g, (_m, _d, ch: string) => ch.toUpperCase());

/** A Lucide icon as pen strokes, centred at (cx, cy), `size` pixels tall. */
function iconPrims(name: string, cx: number, cy: number, size: number, c: Color): Prim[] {
  const node = (icons as Record<string, [string, Record<string, string>][]>)[pascal(name)];
  const k = size / 24;
  const w = Math.max(2, size / 13);
  if (!node) {
    // Unknown icon: a simple circle so the layout still reads.
    return [{ t: "stroke", pts: shapePoints({ k: "circle", p: [cx, cy, size * 0.4], c, w }), c, w }];
  }
  const prims: Prim[] = [];
  for (const [tag, attrs] of node) {
    for (const pts of sampleShape(tag, attrs)) {
      prims.push({ t: "stroke", pts: pts.map(([x, y]) => [cx + (x - 12) * k, cy + (y - 12) * k] as Pt), c, w });
    }
  }
  return prims;
}

// --- formulas: MathJax (in a worker) -> SVG with outlined glyphs -> image -----------------------
let texWorker: Worker | null = null;
const texWaiting = new Map<string, ((svg: string) => void)[]>();
function texToSvg(formula: string): Promise<string> {
  if (!texWorker) {
    // Vite inlines the worker in the portable playground. Data-URL workers are
    // not consistently supported inside sandboxed file:// frames; an in-memory
    // blob works without an external script or network permission.
    if (tex2svgUrl.startsWith("data:")) {
      const comma = tex2svgUrl.indexOf(",");
      const metadata = tex2svgUrl.slice(0, comma);
      const payload = tex2svgUrl.slice(comma + 1);
      const bytes = metadata.endsWith(";base64")
        ? Uint8Array.from(atob(payload), c => c.charCodeAt(0))
        : new TextEncoder().encode(decodeURIComponent(payload));
      const url = URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));
      texWorker = new Worker(url);
      texWorker.addEventListener("message", () => URL.revokeObjectURL(url), { once: true });
      texWorker.addEventListener("error", () => URL.revokeObjectURL(url), { once: true });
    } else texWorker = new Worker(tex2svgUrl);
    texWorker.onmessage = (e: MessageEvent<{ formula: string; svg: string }>) => {
      const list = texWaiting.get(e.data.formula) ?? [];
      texWaiting.delete(e.data.formula);
      list.forEach((r) => r(e.data.svg));
    };
  }
  return new Promise((resolve) => {
    const list = texWaiting.get(formula) ?? [];
    list.push(resolve);
    texWaiting.set(formula, list);
    if (list.length === 1) texWorker!.postMessage({ formula, display: true });
    setTimeout(() => resolve(""), 4000);
  });
}

async function mathPrims(tex: string, x: number, y: number, size: number, c: Color): Promise<Prim[]> {
  const svg = await texToSvg(tex);
  const vb = /viewBox="([-\d.\s]+)"/.exec(svg)?.[1].trim().split(/\s+/).map(Number);
  if (!svg || !vb || vb.length !== 4 || /merror/.test(svg)) {
    return [{ t: "text", x, y: y + size, s: tex, c, size: size * 0.7 }]; // show the source if it won't typeset
  }
  const w = (vb[2] / 1000) * size;
  const h = (vb[3] / 1000) * size;
  // Replace MathJax's own size (in ex units) with pixels, so the image rasterises crisply.
  const colored = svg
    .replace(/currentColor/g, INK[c])
    .replace(/^<svg([^>]*?)\swidth="[^"]*"/, "<svg$1")
    .replace(/^<svg([^>]*?)\sheight="[^"]*"/, "<svg$1")
    .replace(/^<svg /, `<svg width="${Math.round(w * 2)}" height="${Math.round(h * 2)}" `);
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([colored], { type: "image/svg+xml" }));
  try {
    await img.decode();
  } catch {
    return [{ t: "text", x, y: y + size, s: tex, c, size: size * 0.7 }];
  }
  const scale = Math.min(1, (BOARD_W - 20 - x) / w);
  return [{ t: "image", img, x, y, w: w * scale, h: h * scale }];
}

// --- illustrations: the model's SVG, sanitised, traced by the pen, then coloured in -------------
async function illustration(src: string, area: [number, number, number, number]): Promise<Prim[]> {
  const clean = cleanSvg(src);
  if (!clean) return [{ t: "text", x: area[0], y: area[1] + 30, s: "(couldn't draw that one)", c: "dim", size: 18 }];
  const holder = document.createElement("div");
  holder.style.cssText = "position:absolute;left:-10000px;top:0;visibility:hidden";
  holder.innerHTML = clean; // sanitised: shapes and gradients only
  document.body.appendChild(holder);
  const svgEl = holder.querySelector("svg") as SVGSVGElement;
  const vb = svgEl.viewBox.baseVal;
  const vx = vb && vb.width ? vb.x : 0;
  const vy = vb && vb.width ? vb.y : 0;
  const vw = vb && vb.width ? vb.width : Number(svgEl.getAttribute("width")) || 100;
  const vh = vb && vb.height ? vb.height : Number(svgEl.getAttribute("height")) || 100;
  svgEl.setAttribute("width", String(vw));
  svgEl.setAttribute("height", String(vh));
  const [ax, ay, aw, ah] = area;
  const k = Math.min(aw / vw, ah / vh);
  const ox = ax + (aw - vw * k) / 2;
  const oy = ay + (ah - vh * k) / 2;

  const strokes: Prim[] = [];
  const shapes = Array.from(svgEl.querySelectorAll("path,circle,ellipse,rect,line,polyline,polygon"))
    .filter((el) => !el.closest("defs,clipPath,clippath"))
    .slice(0, 300) as SVGGeometryElement[];
  for (const el of shapes) {
    let len = 0;
    try {
      len = el.getTotalLength();
    } catch {
      continue;
    }
    if (!(len > 0)) continue;
    const ctm = el.getCTM();
    const n = Math.max(6, Math.min(70, Math.ceil((len * k) / 5)));
    const step = len / n;
    const paint = (a: string | null) => (a && a !== "none" && !a.startsWith("url(") ? a : null);
    const css = paint(el.getAttribute("stroke")) ?? paint(el.getAttribute("fill")) ?? INK.dim;
    let cur: Pt[] = [];
    let prev: DOMPoint | null = null;
    const flush = () => {
      if (cur.length >= 2) strokes.push({ t: "stroke", pts: cur, c: "white", w: 1.6, css });
      cur = [];
    };
    for (let i = 0; i <= n; i++) {
      let q = el.getPointAtLength(step * i);
      if (ctm) q = q.matrixTransform(ctm);
      if (prev && Math.hypot(q.x - prev.x, q.y - prev.y) > step * 3 + 1) flush(); // a jump between sub-paths
      cur.push([ox + (q.x + vx) * k, oy + (q.y + vy) * k]);
      prev = q;
    }
    flush();
  }
  holder.remove();

  const img = new Image();
  const sized = clean
    .replace(/^<svg([^>]*?)\swidth="[^"]*"/, "<svg$1")
    .replace(/^<svg([^>]*?)\sheight="[^"]*"/, "<svg$1")
    .replace(/^<svg /, `<svg width="${Math.round(vw * k * 2)}" height="${Math.round(vh * k * 2)}" `);
  img.src = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }));
  const prims: Prim[] = strokes;
  const sketchWeight = strokes.reduce((a, p) => a + weight(p), 0);
  try {
    await img.decode();
    prims.push({ t: "image", img, x: ox, y: oy, w: vw * k, h: vh * k, fade: true, wt: Math.max(200, sketchWeight * 0.45) });
  } catch {
    /* keep the sketch */
  }
  return prims;
}

// --- 3D scenes: live WebGL views laid over the board -----------------------------------------------
const scenes: { s3: Scene3D | Simulation3D; area: [number, number, number, number] }[] = [];
function placeScenes(): void {
  const dpr = window.devicePixelRatio || 1;
  for (const { s3, area } of scenes) {
    const [x, y, w, h] = area;
    // A model that takes nearly the whole board gets the whole window, edge to edge.
    if (w * h > BOARD_W * BOARD_H * 0.8) { s3.place(4, 4, canvas.width / dpr - 8, canvas.height / dpr - 8); continue; }
    s3.place((x * view.k + view.ox) / dpr, (y * view.k + view.oy) / dpr, (w * view.k) / dpr, (h * view.k) / dpr);
  }
}
function clearScenes(): void {
  while (scenes.length) scenes.pop()!.s3.dispose();
}

// --- parts of a drawing, so speech can point at one box of a diagram or one curve of a plot ------
/** "flow/i" circles node i of the diagram called flow. Keyed by the drawing's primitives. */
const partsOf = new WeakMap<Prim[], Record<string, [number, number, number, number]>>();
const partKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
function withParts(prims: Prim[], parts: Record<string, [number, number, number, number]>): Prim[] {
  partsOf.set(prims, parts);
  return prims;
}
function ptsBox(pts: Pt[]): [number, number, number, number] {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
}

// --- compile each command to primitives ------------------------------------------------------
function textW(s: string, size: number): number {
  ctx.font = `${size}px ${FONT}`;
  return ctx.measureText(s).width;
}

function niceTicks(lo: number, hi: number, n = 5): number[] {
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}
const fmt = (v: number) => (Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v !== 0) ? v.toExponential(0) : String(Math.round(v * 100) / 100));

async function compile(c: DrawCmd): Promise<Prim[]> {
  switch (c.k) {
    case "screen": // desktop marks never belong on boards
    case "clear":
    case "erase":
      return [];
    case "text":
      return [{ t: "text", x: c.p[0], y: c.p[1], s: c.t, c: c.c, size: c.s }];
    case "box": {
      const [x, y, w, h] = c.p;
      const outline = roundRectPoints(x, y, w, h, Math.min(12, h / 4));
      const prims: Prim[] = [{ t: "stroke", pts: outline, c: c.c, w: c.w, dash: c.dash }];
      if (c.fill) prims.push({ t: "fill", path: outline, c: c.c, alpha: 0.14 });
      if (c.t) prims.push({ t: "text", x: x + w / 2, y: y + h / 2 + c.s * 0.35, s: c.t, c: "white", size: Math.min(c.s, (w - 14) / Math.max(1, c.t.length * 0.6)), align: "center", max: w - 14 });
      return prims;
    }
    case "rect":
    case "circle": {
      const pts = shapePoints(c);
      const prims: Prim[] = [{ t: "stroke", pts, c: c.c, w: c.w, dash: c.dash }];
      if (c.fill) prims.push({ t: "fill", path: pts, c: c.c, alpha: 0.16 });
      return prims;
    }
    case "line":
    case "arrow":
    case "curve":
      return [{ t: "stroke", pts: shapePoints(c), c: c.c, w: c.w, dash: c.dash, head: c.k === "arrow" || (c.k === "curve" && c.head) }];
    case "path":
      return [{ t: "stroke", pts: c.d, c: c.c, w: c.w }];
    case "icon": {
      const prims = iconPrims(c.n, c.p[0], c.p[1], c.s, c.c);
      if (c.t) prims.push({ t: "text", x: c.p[0], y: c.p[1] + c.s / 2 + 22, s: c.t, c: "white", size: 18, align: "center" });
      return prims;
    }
    case "math":
      return mathPrims(c.tex, c.p[0], c.p[1], c.s, c.c);
    case "sim": return [{ t: "simulation", cmd: c, activated: false, wt: 300 }];
    case "scene3d": {
      // Written out first: if the graphics driver takes the window down, the log says what was being built.
      tlogNow("3d", `building a 3D model: ${c.objects.length} objects${c.groups?.length ? `, ${c.groups.length} moving groups` : ""}${c.replace ? " (replaces the board)" : ""}`);
      const t0 = performance.now();
      const s3 = new Scene3D(c.objects, c.camera, c.spin, c.groups);
      s3.reveal(0);
      tlog("3d", `3D model built in ${Math.round(performance.now() - t0)} ms`);
      // Compile detached. Keep the preliminary sketch visible until this geometry
      // has actually been constructed successfully.
      return [{ t: "three", s3, area: c.area }];
    }
    case "svg":
      return illustration(c.svg, c.area);
    case "graph": {
      const L = layoutGraph(c);
      const prims: Prim[] = [];
      const parts: Record<string, [number, number, number, number]> = {};
      for (const n of L.nodes) {
        parts[partKey(n.id)] = [n.x, n.y, n.w, n.h];
        parts[partKey(n.t)] ??= [n.x, n.y, n.w, n.h];
        const outline = roundRectPoints(n.x, n.y, n.w, n.h, Math.min(14, n.h / 3));
        prims.push({ t: "stroke", pts: outline, c: n.c, w: 2.5 });
        prims.push({ t: "fill", path: outline, c: n.c, alpha: 0.12 });
        const kf = n.font / 20;
        const iconSize = n.icon ? NODE_ICON * kf : 0;
        const textH = n.lines.length * n.font * 1.2;
        const top = !!n.icon && n.iconTop;
        const blockY = n.y + (n.h - textH - (top ? iconSize + 8 * kf : 0)) / 2;
        if (n.icon) prims.push(...(top
          ? iconPrims(n.icon, n.x + n.w / 2, blockY + iconSize / 2, iconSize, n.c)
          : iconPrims(n.icon, n.x + 12 * kf + iconSize / 2, n.y + n.h / 2, iconSize, n.c)));
        const cx = n.icon && !top ? n.x + (n.w + iconSize + 12 * kf) / 2 : n.x + n.w / 2;
        n.lines.forEach((l, i) => prims.push({ t: "text", x: cx, y: blockY + (top ? iconSize + 8 * kf : 0) + n.font * (i * 1.2 + 0.95), s: l, c: "white", size: n.font, align: "center", fixed: true }));
      }
      for (const e of L.edges) {
        if (e.pts.length >= 2) prims.push({ t: "stroke", pts: e.pts, c: "amber", w: 2, head: true });
        if (e.t) prims.push({ t: "text", x: e.lx, y: e.ly + e.font * 0.35, s: e.t, c: "amber", size: e.font, align: "center", bg: true, fixed: true });
      }
      return withParts(prims, parts);
    }
    case "plot": {
      const P = samplePlot(c);
      const [ax, ay, aw, ah] = c.area;
      const prims: Prim[] = [];
      const y0 = c.y[0] <= 0 && c.y[1] >= 0 ? P.toY(0) : ay + ah;
      const x0 = c.x[0] <= 0 && c.x[1] >= 0 ? P.toX(0) : ax;
      prims.push({ t: "stroke", pts: [[ax, y0], [ax + aw, y0]], c: "dim", w: 2, head: true });
      prims.push({ t: "stroke", pts: [[x0, ay + ah], [x0, ay]], c: "dim", w: 2, head: true });
      for (const v of niceTicks(c.x[0], c.x[1])) {
        if (Math.abs(v) < 1e-9) continue;
        const x = P.toX(v);
        prims.push({ t: "stroke", pts: [[x, y0 - 4], [x, y0 + 4]], c: "dim", w: 1.5 });
        prims.push({ t: "text", x, y: y0 + 20, s: fmt(v), c: "dim", size: 16, align: "center" });
      }
      for (const v of niceTicks(c.y[0], c.y[1])) {
        if (Math.abs(v) < 1e-9) continue;
        const y = P.toY(v);
        prims.push({ t: "stroke", pts: [[x0 - 4, y], [x0 + 4, y]], c: "dim", w: 1.5 });
        prims.push({ t: "text", x: x0 - 8, y: y + 4, s: fmt(v), c: "dim", size: 16, align: "right" });
      }
      if (c.xl) prims.push({ t: "text", x: ax + aw, y: y0 - 10, s: c.xl, c: "dim", size: 16, align: "right" });
      if (c.yl) prims.push({ t: "text", x: x0 + 10, y: ay + 14, s: c.yl, c: "dim", size: 16 });
      const parts: Record<string, [number, number, number, number]> = {};
      P.curves.forEach((cv, i) => {
        const all = cv.segs.flat();
        if (all.length) { const b = ptsBox(all); parts[String(i)] = b; if (cv.t) parts[partKey(cv.t)] = b; }
      });
      for (const cv of P.curves) {
        for (const seg of cv.segs) prims.push({ t: "stroke", pts: seg, c: cv.c, w: 3 });
        const last = cv.segs.at(-1)?.at(-1);
        if (cv.t && last) prims.push({ t: "text", x: Math.min(last[0], ax + aw - textW(cv.t, 17)) - 4, y: last[1] - 10, s: cv.t, c: cv.c, size: 17 });
      }
      return withParts(prims, parts);
    }
    case "bars": {
      const [ax, ay, aw, ah] = c.area;
      const max = Math.max(...c.data.map((d) => d[1]), 0) || 1;
      const gap = aw / c.data.length;
      const bw = gap * 0.62;
      const prims: Prim[] = [{ t: "stroke", pts: [[ax, ay + ah - 24], [ax + aw, ay + ah - 24]], c: "dim", w: 2 }];
      const parts: Record<string, [number, number, number, number]> = {};
      c.data.forEach(([label, v], i) => {
        const h = Math.max(0, ((ah - 56) * v) / max);
        const x = ax + gap * i + (gap - bw) / 2;
        const y = ay + ah - 24 - h;
        parts[String(i)] = parts[partKey(label)] = [x, y - 24, bw, h + 44];
        const outline: Pt[] = [[x, ay + ah - 24], [x, y], [x + bw, y], [x + bw, ay + ah - 24]];
        prims.push({ t: "stroke", pts: outline, c: c.c, w: 2.5 });
        prims.push({ t: "fill", path: [...outline, outline[0]], c: c.c, alpha: 0.35 });
        prims.push({ t: "text", x: x + bw / 2, y: y - 8, s: `${fmt(v)}${c.unit ? ` ${c.unit}` : ""}`, c: "white", size: 17, align: "center", max: gap - 6 });
        prims.push({ t: "text", x: x + bw / 2, y: ay + ah + 2, s: label, c: "white", size: 17, align: "center", max: gap - 6 });
      });
      return withParts(prims, parts);
    }
  }
}

// --- drawing ---------------------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("canvas");
const ctx = canvas.getContext("2d")!;
const stage = $("stage");

type Job = { cmd: DrawCmd; dur: number; prims?: Promise<Prim[]> };
/** Finished drawings, in order. `id` is the name the model gave it (for pointing and replacing). */
type Drawn = { prims: Prim[]; id?: string; cmd: DrawCmd };
let done: Drawn[] = [];
let jobs: Job[] = [];
let cur: { prims: Prim[]; total: number; t0: number; dur: number; clear: boolean; id?: string; cmd: DrawCmd } | null = null;
let loading = false;
let generation = 0;
let raf = 0;
let view = { k: 1, ox: 0, oy: 0 };
let ui = 1;

function fit(): void {
  ui = applyUiScale();
  const r = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  const pad = 14;
  const k = Math.min((r.width - pad * 2) / BOARD_W, (r.height - pad * 2) / BOARD_H);
  view = { k: k * dpr, ox: ((r.width - BOARD_W * k) / 2) * dpr, oy: ((r.height - BOARD_H * k) / 2) * dpr };
  placeScenes();
  render(performance.now());
}
new ResizeObserver(fit).observe(stage);

function head(from: Pt, to: Pt, c: Color, w: number): void {
  const a = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const s = 9 + w * 2.2;
  ctx.fillStyle = INK[c];
  ctx.beginPath();
  ctx.moveTo(to[0], to[1]);
  ctx.lineTo(to[0] - s * Math.cos(a - 0.42), to[1] - s * Math.sin(a - 0.42));
  ctx.lineTo(to[0] - s * Math.cos(a + 0.42), to[1] - s * Math.sin(a + 0.42));
  ctx.closePath();
  ctx.fill();
}

/** Text is never drawn too small to read, whatever size the model asked for (see readable.ts). */
function textSize(p: Extract<Prim, { t: "text" }>): number {
  if (p.fixed) return p.size;
  const room = p.max ?? (p.align === "center" ? 2 * Math.min(p.x, BOARD_W - p.x) : p.align === "right" ? p.x : BOARD_W - p.x) - 8;
  return readableSize(p.size, view.k / (window.devicePixelRatio || 1), ui, textW(p.s, p.size), room);
}

/** Draw one primitive up to fraction f; returns where the pen is. */
function drawPrim(p: Prim, f: number): Pt | null {
  if (p.t === "stroke") {
    const part = f >= 1 ? p.pts : partialPolyline(p.pts, f);
    if (part.length < 2) return part[0] ?? null;
    ctx.strokeStyle = p.css ?? INK[p.c];
    ctx.lineWidth = p.w;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash(p.dash ? [p.w * 3.5, p.w * 2.8] : []);
    ctx.beginPath();
    ctx.moveTo(part[0][0], part[0][1]);
    for (let i = 1; i < part.length; i++) ctx.lineTo(part[i][0], part[i][1]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (p.head && f >= 1 && part.length >= 2) head(part[Math.max(0, part.length - 3)], part[part.length - 1], p.c, p.w);
    return part[part.length - 1];
  }
  if (p.t === "fill") {
    if (f <= 0) return null;
    ctx.fillStyle = INK[p.c];
    ctx.globalAlpha = p.alpha * Math.min(1, f);
    ctx.beginPath();
    ctx.moveTo(p.path[0][0], p.path[0][1]);
    for (const q of p.path.slice(1)) ctx.lineTo(q[0], q[1]);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    return null;
  }
  if (p.t === "text") {
    const size = textSize(p);
    const shown = p.s.slice(0, Math.ceil(p.s.length * Math.min(1, f)));
    ctx.font = `${size}px ${FONT}`;
    ctx.textAlign = p.align ?? "left";
    const w = ctx.measureText(p.s).width;
    if (p.bg) {
      ctx.fillStyle = "rgba(12,7,3,0.92)";
      const left = p.align === "center" ? p.x - w / 2 : p.align === "right" ? p.x - w : p.x;
      ctx.fillRect(left - 4, p.y - size * 0.85, w + 8, size * 1.15);
    }
    ctx.fillStyle = INK[p.c];
    // Centred text is typed from its final left edge, so it doesn't jump around.
    if (p.align === "center" || p.align === "right") {
      const left = p.align === "center" ? p.x - w / 2 : p.x - w;
      ctx.textAlign = "left";
      ctx.fillText(shown, left, p.y);
      ctx.textAlign = "start";
      return [left + ctx.measureText(shown).width, p.y - size * 0.35];
    }
    ctx.fillText(shown, p.x, p.y);
    ctx.textAlign = "start";
    return [p.x + ctx.measureText(shown).width, p.y - size * 0.35];
  }
  if (p.t === "simulation") {
    // Create/update only when this command actually plays, not during asynchronous compilation.
    if (!p.activated && f > 0) {
      p.activated = true;
      const existing = scenes.find(s => s.s3 instanceof Simulation3D && s.s3.el.dataset.preset === p.cmd.preset && s.area.every((n,i) => n === p.cmd.area[i]));
      if (existing?.s3 instanceof Simulation3D) existing.s3.setCommand(p.cmd);
      else {
        const s3 = new Simulation3D(p.cmd);
        scenes.push({ s3, area: p.cmd.area });
        while (scenes.length > 3) scenes.shift()!.s3.dispose();
        stage.appendChild(s3.el); placeScenes();
      }
    }
    return null;
  }
  if (p.t === "three") {
    p.s3.reveal(f);
    return null;
  }
  if (p.img instanceof HTMLImageElement && !(p.img.complete && p.img.naturalWidth > 0)) return null;
  if (p.fade) {
    // illustrations: colour fades in over the pen sketch
    ctx.globalAlpha = Math.min(1, f);
    ctx.drawImage(p.img, p.x, p.y, p.w, p.h);
    ctx.globalAlpha = 1;
    return null;
  }
  // formulas: revealed left to right
  const w = p.w * Math.min(1, f);
  if (w <= 0) return null;
  ctx.save();
  ctx.beginPath();
  ctx.rect(p.x, p.y - 2, w, p.h + 4);
  ctx.clip();
  ctx.drawImage(p.img, p.x, p.y, p.w, p.h);
  ctx.restore();
  return [p.x + w, p.y + p.h / 2];
}

/** One broken element must never stop the board. */
function safeDraw(p: Prim, f: number): Pt | null {
  if(failedPrims.has(p)) return null;
  try {
    return drawPrim(p, f);
  } catch (e) {
    failedPrims.add(p);recordRenderSkip();
    tlog("ERROR", `a ${p.t} element couldn't be drawn: ${(e as Error)?.message ?? e}`);
    console.warn("ARS board: skipped an element", e);
    return null;
  }
}

/** Draw a whole command at progress f (0..1), primitives one after another by weight. */
function drawPrims(prims: Prim[], total: number, f: number): Pt | null {
  let budget = f * total;
  let tip: Pt | null = null;
  for (const p of prims) {
    const w = weight(p);
    const pf = w === 0 ? (budget > 0 ? 1 : 0) : Math.max(0, Math.min(1, budget / w));
    if (pf <= 0 && w > 0) break;
    const t = safeDraw(p, pf);
    if (t && Number.isFinite(t[0]) && Number.isFinite(t[1])) tip = t;
    budget -= w;
  }
  return f >= 1 ? null : tip;
}

function render(now: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(view.k, 0, 0, view.k, view.ox, view.oy);
  for (const d of done) for (const p of d.prims) safeDraw(p, 1);
  if (cur) {
    const f = Math.min(1, (now - cur.t0) / cur.dur);
    const tip = drawPrims(cur.prims, cur.total, f);
    if (tip) {
      const g = ctx.createRadialGradient(tip[0], tip[1], 0, tip[0], tip[1], 14);
      g.addColorStop(0, "rgba(255,240,210,0.95)");
      g.addColorStop(0.3, "rgba(255,150,40,0.55)");
      g.addColorStop(1, "rgba(255,120,20,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], 14, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  drawHighlights(now);
}

async function next(): Promise<void> {
  if (cur || loading || !jobs.length) return;
  const j = jobs.shift()!;
  loading = true;
  const started = generation;
  const prims = await (j.prims ?? compile(j.cmd)).catch((e: Error) => {
    tlogNow("ERROR", `couldn't draw ${describeDraw(j.cmd)}: ${e?.message ?? e}`, e?.stack);
    return [] as Prim[];
  });
  if (started !== generation) {
    for (const p of prims) if (p.t === "three") p.s3.dispose();
    return; // a reset invalidated this asynchronous job
  }
  loading = false;
  if (j.cmd.k === "erase") {
    removeDrawn(j.cmd.id);
    render(performance.now());
    void next();
    return;
  }
  if (!prims.length && j.cmd.k !== "clear") { recordRenderSkip(); tlog("board", `nothing to draw for ${describeDraw(j.cmd)}`); }
  if (j.cmd.k === "clear" || (j.cmd.k === "scene3d" && j.cmd.replace && prims.some(p => p.t === "three"))) {
    done = [];
    clearScenes();
  }
  for (const p of prims) {
    if (p.t !== "three") continue;
    scenes.push({s3:p.s3,area:p.area});
    while (scenes.length > 3) scenes.shift()!.s3.dispose();
    stage.appendChild(p.s3.el);
    placeScenes();
  }
  // Same name as something already drawn: the new drawing replaces it.
  if (j.cmd.id) removeDrawn(j.cmd.id);
  cur = { prims, total: prims.reduce((a, p) => a + weight(p), 0) || 1, t0: performance.now(), dur: j.dur, clear: j.cmd.k === "clear", id: j.cmd.id, cmd: j.cmd };
  kick();
}

function tick(now: number): void {
  raf = 0;
  render(now);
  if (cur && now - cur.t0 >= cur.dur) {
    if (!cur.clear) done.push({ prims: cur.prims, id: cur.id, cmd: cur.cmd });
    cur = null;
    void next();
  }
  if (cur || highlights.length) kick();
}

function kick(): void {
  if (!raf) raf = requestAnimationFrame(tick);
}

/** Queue a sentence's shapes to be drawn across `ms`. If the pen is behind, catch up first. */
export function play(cmds: DrawCmd[], ms: number): void {
  if (jobs.length) jobs = jobs.map((j) => ({ ...j, dur: Math.min(j.dur, 120) }));
  if (cur) cur.dur = Math.min(cur.dur, performance.now() - cur.t0 + 150);
  const durs = planBatch(cmds, ms);
  // Eagerly compile lightweight jobs; defer WebGL creation to playback so the
  // previous sketch stays visible and cancelling cannot leak unattached contexts.
  cmds.forEach((cmd, i) => jobs.push({ cmd, dur: durs[i] ?? durationMs(cmd), prims: cmd.k === "scene3d" ? undefined : compile(cmd) }));
  void next();
}

// --- header ------------------------------------------------------------------------------------
const titleEl = $("title");
const statusEl = $("status");
const dot = $("dot");
const stats = $<HTMLButtonElement>("visual-stats"), details = $("visual-details");
let answerAudit = "", renderSkips = 0;
let failedPrims = new WeakSet<Prim>();
function refreshAudit(): void {
  stats.hidden = !answerAudit;
  if (!answerAudit) { details.hidden = true; stats.setAttribute("aria-expanded","false"); }
  details.textContent = answerAudit + "\nThis board: "+renderSkips+" skipped rendering commands/elements.";
}
function recordRenderSkip(): void { renderSkips++; refreshAudit(); }
export function receiveAudit(text:string): void { answerAudit=text; refreshAudit(); }
stats.addEventListener("click",()=>{details.hidden=!details.hidden;stats.setAttribute("aria-expanded",String(!details.hidden));});

export function setStatus(text: string, kind: "thinking" | "live" | "done" | "error" | "" = ""): void {
  statusEl.textContent = text;
  dot.className = `dot ${kind}`;
}

/** The browser-only playground uses the same queue and drawing renderer as the desktop. */
export function boardBusy(): boolean {
  return loading || cur !== null || jobs.length > 0;
}

export function resetBoard(title = "…"): void {
  tlog("board", `new page: "${title}"`);
  hideQuiz();
  generation++;
  highlights = [];
  renderSkips=0;failedPrims=new WeakSet<Prim>();receiveAudit("");
  clearScenes();
  done = [];
  jobs = [];
  cur = null;
  loading = false;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  titleEl.textContent = title;
  setStatus("");
  render(performance.now());
}

// --- named drawings: replace, erase, point at --------------------------------------------------
/** Remove every finished drawing called `id` (and its 3D view, if it had one). */
function removeDrawn(id: string): void {
  const gone = done.filter((d) => d.id === id);
  if (!gone.length) return;
  done = done.filter((d) => d.id !== id);
  for (const d of gone) for (const p of d.prims) {
    if (p.t !== "three") continue;
    const i = scenes.findIndex((x) => x.s3 === p.s3);
    if (i >= 0) scenes.splice(i, 1)[0].s3.dispose();
  }
}

type Rect = [number, number, number, number];
/** Where a drawing sits on the board (board units). */
function boundsOf(prims: Prim[]): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { if (Number.isFinite(x) && Number.isFinite(y)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } };
  for (const p of prims) {
    if (p.t === "stroke") for (const q of p.pts) add(q[0], q[1]);
    else if (p.t === "fill") for (const q of p.path) add(q[0], q[1]);
    else if (p.t === "text") {
      const size = textSize(p), w = textW(p.s, size);
      const left = p.align === "center" ? p.x - w / 2 : p.align === "right" ? p.x - w : p.x;
      add(left, p.y - size); add(left + w, p.y + size * 0.3);
    } else if (p.t === "image") { add(p.x, p.y); add(p.x + p.w, p.y + p.h); }
    else if (p.t === "three") { add(p.area[0], p.area[1]); add(p.area[0] + p.area[2], p.area[1] + p.area[3]); }
    else if (p.t === "simulation") { const a = p.cmd.area; add(a[0], a[1]); add(a[0] + a[2], a[1] + a[3]); }
  }
  return x1 >= x0 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

/** Circles on the board: ARS pointing at what it's talking about (orange), or Tommy's own mark (blue). */
type Highlight = { r: Rect; t0: number; who: "ars" | "you" };
let highlights: Highlight[] = [];
const HIGHLIGHT_MS = 2600;

function ellipsePts(r: Rect, pad: number): Pt[] {
  const cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2;
  const rx = r[2] / 2 + pad, ry = r[3] / 2 + pad;
  const pts: Pt[] = [];
  // A hand-drawn loop: starts top-left and overshoots a little.
  for (let i = 0; i <= 56; i++) {
    const a = -2.4 + (i / 56) * Math.PI * 2.12;
    const wob = 1 + 0.03 * Math.sin(i * 1.7);
    pts.push([cx + Math.cos(a) * rx * wob, cy + Math.sin(a) * ry * wob]);
  }
  return pts;
}

function drawHighlights(now: number): void {
  highlights = highlights.filter((h) => now - h.t0 < (h.who === "you" ? HIGHLIGHT_MS * 2 : HIGHLIGHT_MS));
  for (const h of highlights) {
    const age = now - h.t0;
    const life = h.who === "you" ? HIGHLIGHT_MS * 2 : HIGHLIGHT_MS;
    const drawF = Math.min(1, age / 380);
    const alpha = age > life - 500 ? Math.max(0, (life - age) / 500) : 1;
    const pts = ellipsePts(h.r, h.who === "you" ? 6 : 12);
    const part = partialPolyline(pts, drawF);
    if (part.length < 2) continue;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = h.who === "you" ? INK.blue : INK.orange;
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.setLineDash(h.who === "you" ? [10, 7] : []);
    ctx.beginPath();
    ctx.moveTo(part[0][0], part[0][1]);
    for (const q of part.slice(1)) ctx.lineTo(q[0], q[1]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
}

/** ARS says "{fan}": circle the drawing called fan (finished or still being drawn). */
export function pointAt(fullId: string): boolean {
  // "flow/i": one part (a diagram box, a curve, a bar) of the drawing called flow.
  const [id, part] = fullId.split("/");
  const d = [...done].reverse().find((x) => x.id === id);
  const prims = d?.prims ?? (cur?.id === id ? cur.prims : null);
  const partRect = prims && part ? partsOf.get(prims)?.[partKey(part)] : undefined;
  const r = partRect ?? (prims ? boundsOf(prims) : null);
  if (!r) {
    // Maybe it names a part of a 3D model ({piston}): light up that part's name.
    const hit = scenes.some(({ s3 }) => s3 instanceof Scene3D && s3.pointAt(id));
    tlog("point", hit ? `{${id}}: highlighted that part of the 3D model` : `{${id}}: not on this board (drawings here: ${done.map((x) => x.id).filter(Boolean).join(", ") || "none named"})`);
    if (hit) { glow(); return true; }
    return false;
  }
  tlog("point", `{${fullId}}: circled${partRect ? " (that part)" : ""}`);
  highlights = highlights.filter((h) => h.who !== "ars");
  highlights.push({ r, t0: performance.now(), who: "ars" });
  glow();
  kick();
  return true;
}

/** This window is what ARS is talking about now: a short glow on its border. */
let glowTimer = 0;
export function glow(): void {
  const el = document.querySelector(".board");
  if (!el) return;
  el.classList.add("focused");
  clearTimeout(glowTimer);
  glowTimer = window.setTimeout(() => el.classList.remove("focused"), 1600);
}

/** What's inside a rectangle Tommy marked: names and short descriptions of the drawings there. */
function drawingsIn(r: Rect): { ids: string[]; what: string[] } {
  const hit = (b: Rect) => b[0] < r[0] + r[2] && b[0] + b[2] > r[0] && b[1] < r[1] + r[3] && b[1] + b[3] > r[1];
  const ids: string[] = [], what: string[] = [];
  for (const d of done) {
    const b = boundsOf(d.prims);
    if (!b || !hit(b)) continue;
    if (d.id && !ids.includes(d.id)) ids.push(d.id);
    const k = d.cmd.k;
    const label = "t" in d.cmd && typeof d.cmd.t === "string" ? `${k} "${d.cmd.t}"` : k === "math" ? `formula ${(d.cmd as { tex: string }).tex}` : k;
    if (!what.includes(label)) what.push(label);
  }
  return { ids: ids.slice(0, 8), what: what.slice(0, 8) };
}

/** Tommy clicks or circles part of the board: mark it, and tell the orb (it starts listening). */
let pointing: { pts: Pt[]; id: number } | null = null;
function toBoard(e: PointerEvent): Pt {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return [((e.clientX - r.left) * dpr - view.ox) / view.k, ((e.clientY - r.top) * dpr - view.oy) / view.k];
}
canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  pointing = { pts: [toBoard(e)], id: e.pointerId };
});
canvas.addEventListener("pointermove", (e) => {
  if (pointing?.id === e.pointerId) pointing.pts.push(toBoard(e));
});
canvas.addEventListener("pointerup", (e) => {
  if (pointing?.id !== e.pointerId) return;
  const pts = pointing.pts;
  pointing = null;
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  let r: Rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  const click = r[2] < 12 && r[3] < 12;
  if (click) r = [r[0] - 40, r[1] - 30, 80, 60];
  highlights = highlights.filter((h) => h.who !== "you");
  highlights.push({ r, t0: performance.now(), who: "you" });
  kick();
  const inside = drawingsIn(r);
  onPointed?.({ rect: r.map((v) => Math.round(v)) as Rect, click, ...inside });
});
export let onPointed: ((p: { rect: Rect; click: boolean; ids: string[]; what: string[] }) => void) | null = null;
export function setOnPointed(f: typeof onPointed): void { onPointed = f; }

// --- quiz card ----------------------------------------------------------------------------------
type QuizShow = { n: number; q: string; choices: string[]; answer: number; score: { right: number; total: number } };
const quizEl = $("quiz");
let quiz: QuizShow | null = null;
export function showQuiz(qz: QuizShow): void {
  quiz = qz;
  quizEl.replaceChildren();
  const head = document.createElement("div"); head.className = "qn";
  head.innerHTML = `<span></span><span></span>`;
  head.children[0].textContent = `QUESTION ${qz.n}`;
  head.children[1].textContent = qz.score.total ? `score ${qz.score.right}/${qz.score.total}` : "click or say your answer";
  const q = document.createElement("div"); q.className = "qq"; q.textContent = qz.q;
  const grid = document.createElement("div"); grid.className = "qc";
  qz.choices.forEach((c, i) => {
    const b = document.createElement("button"); b.type = "button";
    const letter = document.createElement("b"); letter.textContent = "ABCD"[i];
    b.append(letter, document.createTextNode(c));
    b.addEventListener("click", () => { if (markQuiz(i)) onQuizPick?.(qz.n, i); });
    grid.append(b);
  });
  const result = document.createElement("div"); result.className = "qr";
  quizEl.append(head, q, grid, result);
  quizEl.hidden = false;
  tlog("quiz", `card shown: question ${qz.n} "${qz.q}" · ${qz.choices.map((c, i) => `${"ABCD"[i]}) ${c}`).join(" · ")} · right: ${"ABCD"[qz.answer]}`);
}
/** Mark a pick on the card: green for right, red for wrong (and the right one in green). False if already answered. */
export function markQuiz(pick: number): boolean {
  if (!quiz || quizEl.dataset.done === String(quiz.n)) return false;
  quizEl.dataset.done = String(quiz.n);
  const buttons = [...quizEl.querySelectorAll("button")];
  buttons.forEach((b, i) => { b.disabled = true; if (i === quiz!.answer) b.classList.add("right"); if (i === pick && pick !== quiz!.answer) b.classList.add("wrong"); });
  const right = pick === quiz.answer;
  const r = quizEl.querySelector(".qr")!;
  r.className = `qr ${right ? "right" : "wrong"}`;
  r.textContent = right ? "✓ Right!" : `✗ Not quite: it's ${"ABCD"[quiz.answer]}`;
  tlog("quiz", `answer ${"ABCD"[pick]} → ${right ? "right" : "wrong"}`);
  return true;
}
function hideQuiz(): void { quiz = null; quizEl.hidden = true; delete quizEl.dataset.done; }
let onQuizPick: ((n: number, pick: number) => void) | null = null;

/** A picture of this window for the test log: the drawings, the 3D views and their names. */
async function snapshot(tag: string): Promise<void> {
  try {
    // A window with no size (0x0, e.g. after the window loop failed) made drawImage throw
    // "The object is in an invalid state": say so in the log and still save what we can.
    const empty = !canvas.width || !canvas.height;
    if (empty) tlog("ERROR", `this window has no size (${innerWidth}x${innerHeight}, drawing area ${canvas.width}x${canvas.height})`);
    const out = document.createElement("canvas");
    out.width = canvas.width || 480; out.height = (canvas.height || 276) + 40;
    const c = out.getContext("2d")!;
    c.fillStyle = "#120a05"; c.fillRect(0, 0, out.width, out.height);
    c.fillStyle = "#ffc857"; c.font = `600 20px ${FONT}`; c.fillText(titleEl.textContent ?? "", 14, 27);
    if (!empty) c.drawImage(canvas, 0, 40);
    for (const { s3, area } of scenes) {
      const [x, y, w, h] = area;
      const px = x * view.k + view.ox, py = y * view.k + view.oy + 40, pw = w * view.k, ph = h * view.k;
      if (!(pw > 0 && ph > 0)) continue;
      try {
        if (s3 instanceof Scene3D) s3.drawInto(c, px, py, pw, ph);
        else { const gl = s3.el.querySelector("canvas"); if (gl && gl.width && gl.height) c.drawImage(gl, px, py, pw, ph); }
      } catch (e) { tlog("ERROR", `picture of a 3D view failed: ${(e as Error).message}`); }
    }
    if (quiz && !quizEl.hidden) {
      c.fillStyle = "rgba(20,12,5,.96)"; c.fillRect(20, out.height - 150, out.width - 40, 135);
      c.fillStyle = "#ff9a2e"; c.font = `600 16px ${FONT}`; c.fillText(`QUESTION ${quiz.n}: ${quiz.q}`, 32, out.height - 122);
      c.font = `15px ${FONT}`;
      [...quizEl.querySelectorAll("button")].forEach((b, i) => {
        c.fillStyle = b.classList.contains("right") ? "#7ddc8c" : b.classList.contains("wrong") ? "#ff5a3c" : "#ffe9d2";
        c.fillText(b.textContent ?? "", 32 + (i % 2) * (out.width / 2 - 20), out.height - 88 + Math.floor(i / 2) * 28);
      });
    }
    const file = await tlogImage(tag, out.toDataURL("image/png"));
    tlog("picture", file ? `${file}: what this window showed (${done.length} drawings, ${scenes.length} 3D views)` : "couldn't save a picture of this window");
  } catch (e) {
    tlog("ERROR", `picture of this window failed: ${(e as Error).message}`);
  }
}

// Native app event wiring. A normal browser has no Tauri bridge.
if (inApp()) {
  const me = getCurrentWebviewWindow();
  $("close").addEventListener("click", () => {
    tlog("board", "closed with its ✕");
    void emit("ars:board-closed", me.label);
    if (me.label === "board") void hideBoard().catch(() => me.hide().catch(() => {}));
    else void me.hide().catch(() => hideBoard().catch(() => {}));
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") void emit("ars:cancel");
  });
  const listening = [
    me.listen<{ title?: string }>("board:reset", (e) => resetBoard(e.payload.title || "…")),
    me.listen<string>("board:title", (e) => (titleEl.textContent = e.payload)),
    me.listen<{ cmds: DrawCmd[]; ms: number }>("board:play", (e) => play(e.payload.cmds, e.payload.ms)),
    me.listen<{ text: string; kind?: "thinking" | "live" | "done" | "error" }>("board:status", (e) =>
      setStatus(e.payload.text, e.payload.kind ?? ""),
    ),
    me.listen<string>("board:diagnostics", (e) => receiveAudit(e.payload)),
    me.listen<{ id: string; part?: boolean }>("board:point", (e) => { if (!pointAt(e.payload.id) && !e.payload.part) glow(); }),
    me.listen("board:glow", () => glow()),
    me.listen("ars:ping", () => void emit("ars:board-ready", me.label)),
    me.listen<{ tag: string }>("board:snapshot", (e) => void snapshot(e.payload.tag)),
    me.listen<QuizShow>("board:quiz", (e) => showQuiz(e.payload)),
    me.listen<{ pick: number }>("board:quiz-pick", (e) => void markQuiz(e.payload.pick)),
    me.listen("board:quiz-hide", () => hideQuiz()),
  ];
  setOnPointed((p) => void emit("ars:pointed", { label: me.label, ...p }));
  onQuizPick = (n, pick) => void emit("ars:quiz-answer", { label: me.label, n, pick });
  // Everything is listening now: tell the orb it can send drawings.
  void Promise.allSettled(listening).then(() => emit("ars:board-ready", me.label));
}

fit();
