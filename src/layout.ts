// Diagram layout: the model says what's connected to what; dagre decides where everything goes,
// then the result is scaled into the area the model asked for. No overlaps, tidy arrows.
import dagre from "@dagrejs/dagre";
import { wrapLabel } from "./readable";
import type { Area, Color, Pt } from "./protocol";

type GraphCmd = { area: Area; dir: "LR" | "TB"; nodes: { id: string; t: string; c: Color; icon?: string }[]; edges: { from: string; to: string; t?: string }[] };

export interface LaidNode { id: string; t: string; lines: string[]; iconTop: boolean; c: Color; icon?: string; x: number; y: number; w: number; h: number; font: number }
export interface LaidEdge { pts: Pt[]; t?: string; lx: number; ly: number; font: number }

const FONT = 20;
const LINE = 1.2;
/** Icon size at FONT (before scaling). */
export const NODE_ICON = 34;
const charW = (size: number) => size * 0.6;

type Try = { dir: "LR" | "TB"; wrap: number; iconTop: boolean };

function attempt(g: GraphCmd, o: Try) {
  const G = new dagre.graphlib.Graph({ multigraph: true });
  G.setGraph({ rankdir: o.dir, nodesep: 30, ranksep: 40, edgesep: 18, marginx: 4, marginy: 4 });
  G.setDefaultEdgeLabel(() => ({}));
  const lines = new Map<string, string[]>();
  for (const n of g.nodes) {
    const ls = wrapLabel(n.t, o.wrap);
    lines.set(n.id, ls);
    const tw = Math.max(...ls.map((l) => l.length)) * charW(FONT), th = ls.length * FONT * LINE;
    const top = !!n.icon && o.iconTop, side = !!n.icon && !o.iconTop;
    G.setNode(n.id, { width: Math.max(90, tw + 28 + (side ? NODE_ICON + 10 : 0)), height: Math.max(side ? 58 : 0, th + 24 + (top ? NODE_ICON + 8 : 0)) });
  }
  g.edges.forEach((e, i) => {
    const t = e.t ?? "";
    G.setEdge(e.from, e.to, { width: t.length * charW(16) + 8, height: t ? 22 : 0, labelpos: "c" }, `e${i}`);
  });
  dagre.layout(G);
  const gw = G.graph().width ?? 1, gh = G.graph().height ?? 1;
  return { G, gw, gh, lines, iconTop: o.iconTop, k: Math.min(1.5, g.area[2] / gw, g.area[3] / gh) };
}

/** Of a few ways to set the diagram, the one with the biggest text. The asked direction wins unless the other is clearly more readable. */
export function layoutGraph(g: GraphCmd): { nodes: LaidNode[]; edges: LaidEdge[] } {
  let best: ReturnType<typeof attempt> | null = null, score = 0;
  for (const dir of [g.dir, g.dir === "LR" ? "TB" : "LR"] as const)
    for (const wrap of [40, 16, 11]) for (const iconTop of g.nodes.some((n) => n.icon) ? [false, true] : [false]) {
      const a = attempt(g, { dir, wrap, iconTop });
      const s = a.k * (dir === g.dir ? 1 : 0.75) * (wrap === 40 ? 1.05 : 1);
      if (!best || s > score) { best = a; score = s; }
    }
  const { G, gw, gh, k, lines, iconTop } = best!;
  const [ax, ay, aw, ah] = g.area;
  const ox = ax + (aw - gw * k) / 2;
  const oy = ay + (ah - gh * k) / 2;
  const X = (x: number) => ox + x * k;
  const Y = (y: number) => oy + y * k;

  const nodes = g.nodes.map((n) => {
    const d = G.node(n.id);
    return { ...n, lines: lines.get(n.id)!, iconTop, x: X(d.x - d.width / 2), y: Y(d.y - d.height / 2), w: d.width * k, h: d.height * k, font: FONT * k };
  });
  const edges = g.edges.map((e, i) => {
    const d = G.edge({ v: e.from, w: e.to, name: `e${i}` });
    const pts = (d.points ?? []).map((p: { x: number; y: number }) => [X(p.x), Y(p.y)] as Pt);
    return { pts, ...(e.t ? { t: e.t } : {}), lx: X(d.x ?? 0), ly: Y(d.y ?? 0), font: 16 * k };
  });
  return { nodes, edges };
}
