// The drawing board window. Commands arrive from the bar window as the model
// streams them, and each one is drawn with a moving pen so you watch it appear.
import { listen, emit } from "@tauri-apps/api/event";
import { BOARD_H, BOARD_W, type Color, type DrawCmd, type Pt } from "./protocol";
import { durationMs, partialPolyline, shapePoints } from "./draw";
import { hideBoard } from "./bridge";

const INK: Record<Color, string> = {
  mint: "#78ffe2", blue: "#7cc4ff", violet: "#b79cff", amber: "#ffd36e",
  coral: "#ff8f7a", white: "#e6fbf6", dim: "#5f7f7a",
};
const FONT = '"Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, monospace';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("canvas");
const ctx = canvas.getContext("2d")!;
const stage = $("stage");

let done: DrawCmd[] = [];
let queue: DrawCmd[] = [];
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

function stroke(pts: Pt[], c: Color, w: number): void {
  if (pts.length < 2) return;
  ctx.strokeStyle = INK[c];
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
  ctx.stroke();
}

function arrowHead(x1: number, y1: number, x2: number, y2: number, c: Color, w: number): void {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const s = 10 + w * 2.2;
  ctx.fillStyle = INK[c];
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - s * Math.cos(a - 0.45), y2 - s * Math.sin(a - 0.45));
  ctx.lineTo(x2 - s * Math.cos(a + 0.45), y2 - s * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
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
  if ((c.k === "rect" || c.k === "circle") && c.fill && p >= 1) {
    ctx.fillStyle = INK[c.c] + "24"; // soft fill
    ctx.beginPath();
    if (c.k === "rect") ctx.rect(c.p[0], c.p[1], c.p[2], c.p[3]);
    else ctx.arc(c.p[0], c.p[1], c.p[2], 0, Math.PI * 2);
    ctx.fill();
  }
  const part = partialPolyline(pts, p);
  stroke(part, c.c, c.w);
  if (c.k === "arrow" && p >= 1) arrowHead(c.p[0], c.p[1], c.p[2], c.p[3], c.c, c.w);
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
      // The pen: a small glowing tip that leads the stroke.
      const g = ctx.createRadialGradient(tip[0], tip[1], 0, tip[0], tip[1], 14);
      g.addColorStop(0, "rgba(234,255,251,0.95)");
      g.addColorStop(0.3, "rgba(120,255,226,0.55)");
      g.addColorStop(1, "rgba(120,255,226,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(tip[0], tip[1], 14, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function tick(now: number): void {
  raf = 0;
  if (!cur && queue.length) {
    const cmd = queue.shift()!;
    // A backlog means the stream is ahead of the pen: draw faster to keep up.
    const speedup = queue.length > 8 ? 3 : queue.length > 3 ? 2 : 1;
    cur = { cmd, t0: now, dur: durationMs(cmd, speedup) };
    if (cmd.k === "clear") done = [];
  }
  render(now);
  if (cur && now - cur.t0 >= cur.dur) {
    if (cur.cmd.k !== "clear") done.push(cur.cmd);
    cur = null;
  }
  if (cur || queue.length) raf = requestAnimationFrame(tick);
}

function kick(): void {
  if (!raf) raf = requestAnimationFrame(tick);
}

// --- header -------------------------------------------------------------------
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

// --- events from the bar ---------------------------------------------------------
void listen<{ title?: string }>("board:reset", (e) => {
  done = [];
  queue = [];
  cur = null;
  titleEl.textContent = e.payload.title || "…";
  deeper.hidden = true;
  render(performance.now());
});
void listen<string>("board:title", (e) => (titleEl.textContent = e.payload));
void listen<DrawCmd>("board:cmd", (e) => {
  queue.push(e.payload);
  kick();
});
void listen<{ text: string; kind?: "thinking" | "live" | "done" | "error" }>("board:status", (e) =>
  setStatus(e.payload.text, e.payload.kind ?? ""),
);
void listen<{ available: boolean; running: boolean }>("board:deep", (e) => {
  deeper.hidden = !e.payload.available && !e.payload.running;
  deeper.disabled = e.payload.running;
  deeper.textContent = e.payload.running ? "✦ Thinking deeper…" : "✦ Go deeper";
});

fit();
