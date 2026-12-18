// Data-only scene extensions. No scripts, callbacks, external assets or general evaluator.
import type { Pt, V3 } from "./protocol";
export type Axis = "x" | "y" | "z";
export type Frame3 = { t: number; p: V3; rot: V3 };
export type Motion3 =
  | { type: "rotate"; axis: Axis; period: number; direction: 1 | -1 }
  | { type: "keyframes"; period: number; mode: "loop" | "pingpong"; frames: Frame3[] };
export type Group3 = { id: string; parent?: string; p: V3; rot: V3; motion?: Motion3 };
export type Repeat3 = { axis: Axis; count: number; center: V3 };
export type Section3 = { y: number; pts: Pt[] };

export const bounded3 = (v: unknown, lo: number, hi: number, dflt = 0): number =>
  Math.round(Math.min(hi, Math.max(lo, typeof v === "number" && Number.isFinite(v) ? v : dflt)) * 1000) / 1000;
export const vector3 = (v: unknown, limit = 50): V3 | undefined =>
  Array.isArray(v) && v.length === 3 && v.every(n => typeof n === "number" && Number.isFinite(n))
    ? v.map(n => bounded3(n,-limit,limit)) as V3 : undefined;
const record = (v: unknown): Record<string,unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string,unknown> : undefined;
export const groupId = (v: unknown) => typeof v === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,23}$/.test(v) ? v : undefined;
const axis = (v: unknown): Axis | undefined => v === "x" || v === "y" || v === "z" ? v : undefined;

export function parseMotion(v: unknown): Motion3 | undefined {
  const m = record(v); if (!m) return;
  const period = bounded3(m.period, .25, 60, 4);
  if (m.type === "rotate") {
    const a = axis(m.axis); if (a) return {type:"rotate",axis:a,period,direction:m.direction===-1?-1:1};
  }
  if (m.type === "keyframes" && Array.isArray(m.frames) && m.frames.length >= 2 && m.frames.length <= 16) {
    const frames: Frame3[] = [];
    for (const raw of m.frames) {
      const f = record(raw);
      if (!f || typeof f.t !== "number" || !Number.isFinite(f.t) || f.t < 0 || f.t > 1 || (frames.length && f.t <= frames.at(-1)!.t)) return;
      const p = f.p === undefined ? [0,0,0] as V3 : vector3(f.p, 20);
      const rot = f.rot === undefined ? [0,0,0] as V3 : vector3(f.rot, 1440);
      if (!p || !rot) return;
      frames.push({t:f.t,p,rot});
    }
    if (frames[0].t !== 0 || frames.at(-1)!.t !== 1) return;
    return {type:"keyframes",period,mode:m.mode==="pingpong"?"pingpong":"loop",frames};
  }
}
export function parseGroups(v: unknown): Group3[] {
  const result: Group3[] = [], seen = new Set<string>();
  if (!Array.isArray(v)) return result;
  for (const raw of v.slice(0,12)) {
    const g = record(raw), id = groupId(g?.id); if (!g || !id || seen.has(id)) continue;
    const parent = groupId(g.parent);
    // Parent must precede child. No cycles and at most 12 groups.
    if (g.parent !== undefined && (!parent || !seen.has(parent))) continue;
    const p = vector3(g.p) ?? [0,0,0], rot = vector3(g.rot,360) ?? [0,0,0], motion = parseMotion(g.motion);
    result.push({id,p,rot,...(parent?{parent}:{}),...(motion?{motion}:{})}); seen.add(id);
  }
  return result;
}
export function parseRepeat(v: unknown): Repeat3 | undefined {
  const r = record(v), a = axis(r?.axis);
  if (!r || !a || typeof r.count !== "number" || !Number.isFinite(r.count)) return;
  return {axis:a,count:Math.round(bounded3(r.count,2,24)),center:vector3(r.center)??[0,0,0]};
}
export function parseSections(v: unknown): Section3[] | undefined {
  if (!Array.isArray(v) || v.length < 2 || v.length > 8) return;
  const sections: Section3[] = []; let count=0;
  for (const raw of v) {
    const s=record(raw); if (!s || typeof s.y !== "number" || !Number.isFinite(s.y) || Math.abs(s.y)>20 || !Array.isArray(s.pts) || s.pts.length<3 || s.pts.length>24) return;
    if (count && s.pts.length!==count) return; count=s.pts.length;
    if (sections.length && s.y<=sections.at(-1)!.y) return;
    const pts:Pt[]=[];
    for (const p of s.pts) {
      if (!Array.isArray(p) || p.length!==2 || !p.every(n=>typeof n==="number"&&Number.isFinite(n)&&Math.abs(n)<=20)) return;
      pts.push([p[0],p[1]]);
    }
    // Exclude degenerate polygons; triangulation is fast and bounded even for malformed shapes.
    const area=pts.reduce((sum,p,i)=>{const q=pts[(i+1)%pts.length];return sum+p[0]*q[1]-q[0]*p[1];},0);
    if (Math.abs(area)<.00001) return;
    sections.push({y:s.y,pts});
  }
  return sections;
}
export function motionPose(m: Motion3, seconds: number): {p:V3;rot:V3} {
  const phase=((seconds/m.period)%1+1)%1;
  if(m.type==="rotate"){
    const rot:V3=[0,0,0];rot[["x","y","z"].indexOf(m.axis)]=phase*360*m.direction;return {p:[0,0,0],rot};
  }
  const t=m.mode==="pingpong"?1-Math.abs(2*phase-1):phase;
  const i=Math.max(0,m.frames.findIndex(f=>f.t>=t)-1);
  const a=m.frames[i],b=m.frames[i+1],u=(t-a.t)/(b.t-a.t);
  const mix=(x:V3,y:V3)=>x.map((v,j)=>v+(y[j]-v)*u) as V3;
  return {p:mix(a.p,b.p),rot:mix(a.rot,b.rot)};
}
