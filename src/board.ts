// An explanation box. Shapes arrive in batches, one batch per spoken sentence, each with
// the time that sentence takes to say; the pen draws the batch across that time.
import { emit } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { BOARD_H, BOARD_W, type Color, type DrawCmd, type Pt } from "./protocol";
import { durationMs, partialPolyline, planBatch, shapePoints } from "./draw";
import { hideBoard } from "./bridge";

const INK: Record<Color, string> = {
  orange: "#ff9a2e", amber: "#ffc857", red: "#ff5a3c", blue: "#6cb6ff",
  green: "#7ddc8c", white: "#ffeedd", dim: "#8a6a50",
};
const FONT = '"Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, monospace';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("canvas");
const ctx = canvas.getContext("2d")!;
const stage = $("stage");

type Job = { cmd: DrawCmd; dur: number };
let done: DrawCmd[] = [];
let jobs: Job[] = [];
let cur: { cmd: DrawCmd; t0: number; dur: number } | null = null;
let raf = 0;
let view = { k: 1, ox: 0, oy: 0 };

function fit(): void {
  const r = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  const pad = 18;
  const k = Math.min((r.width - pad * 2) / BOARD_W, (r.height - pad * 2) / BOARD_H);
  view = { k: k * dpr, ox: ((r.width - BOARD_W * k) / 2) * dpr, oy: ((r.height - BOARD_H * k) / 2) * dpr };
  render(performance.now());
}
new ResizeObserver(fit).observe(stage);

function stroke(pts: Pt[], c: Color, w: number, dash?: boolean): void {
  if (pts.length < 2) return;
  ctx.strokeStyle = INK[c];
  ctx.lineWidth = w;
  ctx.setLineDash(dash ? [w * 3.5, w * 2.8] : []);
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
  ctx.stroke();
  ctx.setLineDash([]);
}

function arrowHead(from: Pt, to: Pt, c: Color, w: number): void {
  const a = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const s = 10 + w * 2.2;
  ctx.fillStyle = INK[c];
  ctx.beginPath();
  ctx.moveTo(to[0], to[1]);
  ctx.lineTo(to[0] - s * Math.cos(a - 0.45), to[1] - s * Math.sin(a - 0.45));
  ctx.lineTo(to[0] - s * Math.cos(a + 0.45), to[1] - s * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
}

/** Wrap `text` into lines no wider than `maxW` at the current font. */
function wrap(text: string, maxW: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxW && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/** Draw `c` up to fraction `p`; returns where the pen is. */
function drawCmd(c: DrawCmd, p: number): Pt | null {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (c.k === "clear") return null;
  if (c.k === "text") {
    const n = Math.ceil(c.t.length * Math.min(1, p));
    const shown = c.t.slice(0, n);
    ctx.font = `${c.s}px ${FONT}`;
    ctx.fillStyle = INK[c.c];
    ctx.fillText(shown, c.p[0], c.p[1]);
    return [c.p[0] + ctx.measureText(shown).width, c.p[1] - c.s * 0.35];
  }
  const pts = shapePoints(c);
  // Boxes: outline first (70% of the time), then the label is written in.
  const outlineP = c.k === "box" && c.t ? Math.min(1, p / 0.7) : p;
  const filled = (c.k === "rect" || c.k === "circle" || c.k === "box") && c.fill;
  if (filled && outlineP >= 1) {
    ctx.fillStyle = INK[c.c] + "26";
    ctx.beginPath();
    if (c.k === "circle") ctx.arc(c.p[0], c.p[1], c.p[2], 0, Math.PI * 2);
    else ctx.rect(c.p[0], c.p[1], c.p[2], c.p[3]);
    ctx.fill();
  }
  const part = partialPolyline(pts, outlineP);
  stroke(part, c.c, c.w, "dash" in c && c.dash);
  if (c.k === "arrow" && p >= 1) arrowHead([c.p[0], c.p[1]], [c.p[2], c.p[3]], c.c, c.w);
  if (c.k === "curve" && c.head && p >= 1) arrowHead(pts[pts.length - 3], pts[pts.length - 1], c.c, c.w);
  if (c.k === "box" && c.t && outlineP >= 1) {
    ctx.font = `${c.s}px ${FONT}`;
    ctx.fillStyle = INK.white;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const lines = wrap(c.t, c.p[2] - 16);
    const total = Math.ceil(c.t.length * Math.min(1, (p - 0.7) / 0.3));
    let used = 0;
    const lh = c.s * 1.2;
    const y0 = c.p[1] + c.p[3] / 2 - ((lines.length - 1) * lh) / 2;
    lines.forEach((l, i) => {
      const show = l.slice(0, Math.max(0, total - used));
      used += l.length + 1;
      if (show) ctx.fillText(show, c.p[0] + c.p[2] / 2, y0 + i * lh);
    });
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
  }
  return part[part.length - 1] ?? null;
}

function render(now: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(view.k, 0, 0, view.k, view.ox, view.oy);
  for (const c of done) drawCmd(c, 1);
  if (cur) {
    const p = Math.min(1, (now - cur.t0) / cur.dur);
    const tip = drawCmd(cur.cmd, p);
    if (tip && p < 1) {
      // The pen: a glowing tip leading the stroke.
      const g = ctx.createRadialGradient(tip[0], tip[1], 0, tip[0], tip[1], 15);
      g.addColorStop(0, "rgba(255,240,210,0.95)");
      g.addColorStop(0.3, "rgba(255,150,40,0.55)");
      g.addColorStop(1, "rgba(255,120,20,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], 15, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function tick(now: number): void {
  raf = 0;
  if (!cur && jobs.length) {
    const j = jobs.shift()!;
    cur = { cmd: j.cmd, t0: now, dur: j.dur };
    if (j.cmd.k === "clear") done = [];
  }
  render(now);
  if (cur && now - cur.t0 >= cur.dur) {
    if (cur.cmd.k !== "clear") done.push(cur.cmd);
    cur = null;
    if (jobs.length) raf = requestAnimationFrame(tick);
  }
  if (cur) raf = raf || requestAnimationFrame(tick);
}

function kick(): void {
  if (!raf) raf = requestAnimationFrame(tick);
}

/** Queue a sentence's shapes to be drawn across `ms`. If the pen is behind, catch up first. */
function play(cmds: DrawCmd[], ms: number): void {
  if (jobs.length) jobs = jobs.map((j) => ({ ...j, dur: Math.min(j.dur, 120) }));
  if (cur) cur.dur = Math.min(cur.dur, performance.now() - cur.t0 + 150);
  const durs = planBatch(cmds, ms);
  cmds.forEach((cmd, i) => jobs.push({ cmd, dur: durs[i] ?? durationMs(cmd) }));
  kick();
}

// --- header -----------------------------------------------------------------------
const titleEl = $("title");
const statusEl = $("status");
const dot = $("dot");
const deeper = $<HTMLButtonElement>("deeper");

function setStatus(text: string, kind: "thinking" | "live" | "done" | "error" | "" = ""): void {
  statusEl.textContent = text;
  dot.className = `dot ${kind}`;
}

deeper.addEventListener("click", () => void emit("ars:deeper"));
$("close").addEventListener("click", () => {
  void emit("ars:board-closed");
  void hideBoard().catch(() => {});
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") void emit("ars:cancel");
});

// --- events from the orb (sent to this window only) -------------------------------------
const me = getCurrentWebviewWindow();
const listen = me.listen.bind(me);
void listen<{ title?: string }>("board:reset", (e) => {
  done = [];
  jobs = [];
  cur = null;
  titleEl.textContent = e.payload.title || "…";
  deeper.hidden = true;
  setStatus("");
  render(performance.now());
});
void listen<string>("board:title", (e) => (titleEl.textContent = e.payload));
void listen<{ cmds: DrawCmd[]; ms: number }>("board:play", (e) => play(e.payload.cmds, e.payload.ms));
void listen<{ text: string; kind?: "thinking" | "live" | "done" | "error" }>("board:status", (e) =>
  setStatus(e.payload.text, e.payload.kind ?? ""),
);
void listen<{ available: boolean; running: boolean }>("board:deep", (e) => {
  deeper.hidden = !e.payload.available && !e.payload.running;
  deeper.disabled = e.payload.running;
  deeper.textContent = e.payload.running ? "✦ Thinking deeper…" : "✦ Go deeper";
});

fit();
