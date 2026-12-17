// Function plots: the model gives formulas like "sin(x)" and ranges; math.js evaluates them in
// its sandbox (no JavaScript, no assignments, no imports) and we sample them into the plot area.
import { compile, parse } from "mathjs";
import type { Area, Color, Pt } from "./protocol";

type PlotCmd = { area: Area; x: [number, number]; y: [number, number]; fns: { f: string; c: Color; t: string }[] };

export interface Plotted {
  toX: (x: number) => number;
  toY: (y: number) => number;
  curves: { segs: Pt[][]; c: Color; t: string }[];
}

const ALLOWED_FNS = new Set([
  "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "exp", "log", "log10", "log2",
  "sqrt", "cbrt", "abs", "sign", "floor", "ceil", "round", "min", "max", "pow", "mod",
]);
/** Only plain maths: numbers, operators, a few functions, pi, e and the given variables. */
function safe(f: string, vars: string[] = ["x"]): boolean {
  const ALLOWED_SYMBOLS = new Set([...vars, "pi", "e"]);
  try {
    let ok = true;
    parse(f).traverse((node, _path, parent) => {
      const t = node.type;
      if (t === "SymbolNode") {
        const name = (node as unknown as { name: string }).name;
        const isFnName = parent?.type === "FunctionNode" && (parent as unknown as { fn: unknown }).fn === node;
        if (isFnName ? !ALLOWED_FNS.has(name) : !ALLOWED_SYMBOLS.has(name)) ok = false;
      } else if (!["OperatorNode", "ConstantNode", "ParenthesisNode", "FunctionNode"].includes(t)) ok = false;
    });
    return ok;
  } catch {
    return false;
  }
}

export function samplePlot(p: PlotCmd, samples = 160): Plotted {
  const [ax, ay, aw, ah] = p.area;
  const toX = (x: number) => ax + ((x - p.x[0]) / (p.x[1] - p.x[0])) * aw;
  const toY = (y: number) => ay + ah - ((y - p.y[0]) / (p.y[1] - p.y[0])) * ah;
  const span = p.y[1] - p.y[0];
  const curves = p.fns.map((fn) => {
    const segs: Pt[][] = [];
    if (!safe(fn.f)) return { segs, c: fn.c, t: fn.t };
    const code = compile(fn.f);
    let cur: Pt[] = [];
    let prev: number | null = null;
    for (let i = 0; i <= samples; i++) {
      const x = p.x[0] + ((p.x[1] - p.x[0]) * i) / samples;
      let y: number;
      try {
        const v = code.evaluate({ x });
        y = typeof v === "number" ? v : NaN;
      } catch {
        y = NaN;
      }
      const inside = Number.isFinite(y) && y >= p.y[0] - span * 0.02 && y <= p.y[1] + span * 0.02;
      const jump = prev !== null && Number.isFinite(y) && Math.abs(y - prev) > span * 0.8; // asymptote
      if (!inside || jump) {
        if (cur.length >= 2) segs.push(cur);
        cur = [];
      }
      if (inside) cur.push([toX(x), Math.min(ay + ah, Math.max(ay, toY(y)))]);
      prev = Number.isFinite(y) ? y : null;
    }
    if (cur.length >= 2) segs.push(cur);
    return { segs, c: fn.c, t: fn.t };
  });
  return { toX, toY, curves };
}

/** A sandboxed function of the given variables, or null if `f` isn't plain maths. */
export function safeFunction(f: string, vars: string[]): ((scope: Record<string, number>) => number) | null {
  if (!safe(f, vars)) return null;
  try {
    const code = compile(f);
    return (scope) => {
      try {
        const v = code.evaluate({ ...scope });
        return typeof v === "number" ? v : NaN;
      } catch {
        return NaN;
      }
    };
  } catch {
    return null;
  }
}
