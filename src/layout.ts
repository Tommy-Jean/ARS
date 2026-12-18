// Diagram layout: the model says what's connected to what; dagre decides where everything goes,
// then the result is scaled into the area the model asked for. No overlaps, tidy arrows.
import dagre from "@dagrejs/dagre";
import type { Area, Color, Pt } from "./protocol";

type GraphCmd = { area: Area; dir: "LR" | "TB"; nodes: { id: string; t: string; c: Color; icon?: string }[]; edges: { from: string; to: string; t?: string }[] };

export interface LaidNode { id: string; t: string; c: Color; icon?: string; x: number; y: number; w: number; h: number; font: number }
export interface LaidEdge { pts: Pt[]; t?: string; lx: number; ly: number }

const FONT = 20;
const charW = (size: number) => size * 0.6;

export function layoutGraph(g: GraphCmd): { nodes: LaidNode[]; edges: LaidEdge[] } {
  const G = new dagre.graphlib.Graph({ multigraph: true });
  G.setGraph({ rankdir: g.dir, nodesep: 36, ranksep: 70, edgesep: 18, marginx: 4, marginy: 4 });
  G.setDefaultEdgeLabel(() => ({}));
  for (const n of g.nodes) {
    const w = Math.max(110, n.t.length * charW(FONT) + 36 + (n.icon ? 34 : 0));
    G.setNode(n.id, { width: w, height: n.icon ? 64 : 52 });
  }
  g.edges.forEach((e, i) => {
    const t = e.t ?? "";
    G.setEdge(e.from, e.to, { width: t.length * charW(16) + 8, height: t ? 20 : 0, labelpos: "c" }, `e${i}`);
  });
  dagre.layout(G);
  const gw = G.graph().width ?? 1;
  const gh = G.graph().height ?? 1;
  const [ax, ay, aw, ah] = g.area;
  const k = Math.min(1.4, aw / gw, ah / gh);
  const ox = ax + (aw - gw * k) / 2;
  const oy = ay + (ah - gh * k) / 2;
  const X = (x: number) => ox + x * k;
  const Y = (y: number) => oy + y * k;

  const nodes = g.nodes.map((n) => {
    const d = G.node(n.id);
    return { ...n, x: X(d.x - d.width / 2), y: Y(d.y - d.height / 2), w: d.width * k, h: d.height * k, font: Math.max(12, Math.min(26, FONT * k)) };
  });
  const edges = g.edges.map((e, i) => {
    const d = G.edge({ v: e.from, w: e.to, name: `e${i}` });
    const pts = (d.points ?? []).map((p: { x: number; y: number }) => [X(p.x), Y(p.y)] as Pt);
    return { pts, ...(e.t ? { t: e.t } : {}), lx: X(d.x ?? 0), ly: Y(d.y ?? 0) };
  });
  return { nodes, edges };
}
