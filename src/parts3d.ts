// The 3D parts library: ready-made, detailed parts the model places with one short line
// ({"type":"part","name":"gear","n":24,"p":[0,0,0],"move":"spin"}). Writing "gear" instead of
// hundreds of coordinates is what makes 3D models fast to generate and good to look at.
// Every part is built around its natural axis, y, centred on the origin, about 2 units tall/wide
// at s = 1, from the numbers the model gave (all already clamped in protocol.ts).
import * as THREE from "three";
import type { Obj3, PartName } from "./protocol";
import type { Motion3 } from "./motion3d";

type Mats = { main: THREE.Material; metal: THREE.Material; dark: THREE.Material; glass: THREE.Material; red: THREE.Material; blue: THREE.Material; copper: THREE.Material };

export function partMaterials(main: THREE.Material): Mats {
  const std = (color: number, roughness: number, metalness: number, opacity = 1) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, side: THREE.DoubleSide });
  return {
    main,
    metal: std(0xc9c4bc, 0.32, 0.75),
    dark: std(0x3a2f28, 0.7, 0.3),
    glass: std(0xcfe8ff, 0.08, 0.05, 0.3),
    red: std(0xff5a3c, 0.5, 0.1),
    blue: std(0x6cb6ff, 0.5, 0.1),
    copper: std(0xc8703c, 0.35, 0.8),
  };
}

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  return o;
};
const lathe = (pts: [number, number][], m: THREE.Material, segs = 48) =>
  new THREE.Mesh(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)), segs), m);

/** A flat shape extruded `h` thick, standing on the y axis (its face is the xz plane). */
function extrudeY(shape: THREE.Shape, h: number, m: THREE.Material, bevel = 0.02): THREE.Mesh {
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 24 });
  g.translate(0, 0, -h / 2);
  g.rotateX(-Math.PI / 2);
  return new THREE.Mesh(g, m);
}

function gear(n: number, r: number, h: number, m: Mats): THREE.Object3D {
  const teeth = Math.max(6, Math.min(48, n)), root = r * 0.84, shape = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2, step = (Math.PI * 2) / teeth;
    const pts: [number, number][] = [[root, a], [r, a + step * 0.15], [r, a + step * 0.45], [root, a + step * 0.6], [root, a + step]];
    pts.forEach(([rad, ang], j) => (i === 0 && j === 0 ? shape.moveTo : shape.lineTo).call(shape, Math.cos(ang) * rad, Math.sin(ang) * rad));
  }
  const hole = new THREE.Path();
  hole.absarc(0, 0, r * 0.18, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const g = new THREE.Group();
  g.add(extrudeY(shape, h, m.main));
  // Lightening holes and a hub make it read as a real gear.
  g.add(mesh(new THREE.CylinderGeometry(r * 0.3, r * 0.3, h * 1.3, 32), m.metal));
  if (r > 0.6) for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    g.add(mesh(new THREE.CylinderGeometry(r * 0.1, r * 0.1, h * 1.02, 16), m.dark, Math.cos(a) * r * 0.55, 0, Math.sin(a) * r * 0.55));
  }
  return g;
}

function piston(r: number, h: number, m: Mats): THREE.Object3D {
  const g = new THREE.Group();
  const y0 = -h / 2, y1 = h / 2;
  g.add(lathe([[0, y1 + r * 0.06], [r * 0.7, y1 + r * 0.04], [r * 0.98, y1], [r * 0.98, y0], [r * 0.9, y0], [0, y0]], m.main));
  for (let i = 0; i < 3; i++) g.add(mesh(new THREE.TorusGeometry(r * 0.985, r * 0.025, 8, 48).rotateX(Math.PI / 2), m.dark, 0, y1 - h * (0.12 + i * 0.1), 0));
  g.add(mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.2, r * 2.05, 20).rotateZ(Math.PI / 2), m.metal, 0, -h * 0.1, 0));
  return g;
}

function conrod(len: number, m: Mats): THREE.Object3D {
  const g = new THREE.Group(), small = len * 0.12, big = len * 0.22;
  g.add(mesh(new THREE.TorusGeometry(small, small * 0.45, 12, 32), m.main, 0, len / 2, 0));
  g.add(mesh(new THREE.TorusGeometry(big, big * 0.35, 12, 40), m.main, 0, -len / 2, 0));
  g.add(mesh(new THREE.BoxGeometry(small * 1.1, len - small - big, small * 0.9), m.main));
  g.add(mesh(new THREE.BoxGeometry(small * 0.5, len - small - big, small * 1.3), m.metal));
  return g;
}

function crankshaft(n: number, len: number, m: Mats): THREE.Object3D {
  const g = new THREE.Group(), throws = Math.max(1, Math.min(6, n)), throwR = len * 0.12, pitch = len / (throws + 1);
  g.add(mesh(new THREE.CylinderGeometry(len * 0.045, len * 0.045, len, 24), m.metal));
  for (let i = 0; i < throws; i++) {
    const y = -len / 2 + pitch * (i + 1), a = throws === 4 ? [0, Math.PI, Math.PI, 0][i] : (i / throws) * Math.PI * 2;
    const x = Math.cos(a) * throwR, z = Math.sin(a) * throwR;
    for (const dy of [-pitch * 0.28, pitch * 0.28]) {
      const web = mesh(new THREE.BoxGeometry(throwR * 2.6, pitch * 0.12, throwR * 1.2), m.main, x / 2, y + dy, z / 2);
      web.rotation.y = -a;
      g.add(web);
    }
    g.add(mesh(new THREE.CylinderGeometry(len * 0.05, len * 0.05, pitch * 0.5, 20), m.metal, x, y, z));
  }
  return g;
}

function valve(r: number, len: number, m: Mats): THREE.Object3D {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r * 0.12, r * 0.12, len, 16), m.metal));
  g.add(lathe([[0, -len / 2 - r * 0.15], [r, -len / 2 - r * 0.12], [r, -len / 2 - r * 0.02], [r * 0.15, -len / 2 + r * 0.6], [0, -len / 2 + r * 0.6]], m.main));
  g.add(mesh(new THREE.CylinderGeometry(r * 0.25, r * 0.25, r * 0.15, 16), m.dark, 0, len / 2 - r * 0.2, 0));
  return g;
}

/** Twisted blades around the y axis: propellers, fans and turbines. */
function bladed(n: number, r: number, chord: number, twist: number, hubR: number, m: Mats, nose: boolean): THREE.Object3D {
  const g = new THREE.Group(), blades = Math.max(2, Math.min(32, n));
  for (let i = 0; i < blades; i++) {
    const pivot = new THREE.Group();
    pivot.rotation.y = (i / blades) * Math.PI * 2;
    const blade = mesh(new THREE.SphereGeometry(0.5, 20, 12), m.main, (hubR + r) / 2, 0, 0);
    blade.scale.set(r - hubR, 0.05 * r, chord);
    blade.rotation.x = twist;
    pivot.add(blade);
    g.add(pivot);
  }
  g.add(mesh(new THREE.CylinderGeometry(hubR, hubR, chord * 1.1, 32), m.metal));
  if (nose) g.add(mesh(new THREE.ConeGeometry(hubR, hubR * 1.6, 32), m.metal, 0, chord * 0.55 + hubR * 0.8, 0));
  return g;
}

function wing(len: number, chord: number, m: Mats): THREE.Object3D {
  // A NACA-like 12% airfoil in the xz plane, lofted along y (the span), tapering to the tip.
  const foil = (c: number): THREE.Vector2[] => {
    const up: THREE.Vector2[] = [], down: THREE.Vector2[] = [];
    for (let i = 0; i <= 12; i++) {
      const x = (1 - Math.cos((i / 12) * Math.PI)) / 2;
      const t = 0.6 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1015 * x ** 4);
      up.push(new THREE.Vector2((x - 0.3) * c, (t + 0.02 * Math.sin(Math.PI * x)) * c));
      down.push(new THREE.Vector2((x - 0.3) * c, (-t + 0.02 * Math.sin(Math.PI * x)) * c));
    }
    return [...up, ...down.reverse().slice(1, -1)];
  };
  const root = foil(chord), tip = foil(chord * 0.5), n = root.length, pos: number[] = [], idx: number[] = [];
  for (const [sec, y, sweep] of [[root, -len / 2, 0], [tip, len / 2, chord * 0.3]] as const) for (const p of sec) pos.push(p.x + sweep, y, p.y);
  for (let i = 0; i < n; i++) { const a = i, b = (i + 1) % n; idx.push(a, b, b + n, a, b + n, a + n); }
  for (const [base, flip] of [[0, true], [n, false]] as const) {
    const tri = THREE.ShapeUtils.triangulateShape((base ? tip : root), []);
    for (const [a, b, c] of tri) idx.push(base + a, base + (flip ? c : b), base + (flip ? b : c));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  // Lie flat like a real wing: span along x, chord along z, thickness up.
  geo.rotateZ(-Math.PI / 2);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, m.main);
}

function wheel(r: number, w: number, m: Mats): THREE.Object3D {
  const g = new THREE.Group();
  g.add(mesh(new THREE.TorusGeometry(r * 0.78, r * 0.22, 20, 48).rotateX(Math.PI / 2), m.dark));
  g.add(mesh(new THREE.CylinderGeometry(r * 0.6, r * 0.6, w * 0.6, 40), m.metal));
  g.add(mesh(new THREE.CylinderGeometry(r * 0.16, r * 0.16, w, 24), m.main));
  for (let i = 0; i < 5; i++) {
    const s = mesh(new THREE.BoxGeometry(r * 0.45, w * 0.65, r * 0.09), m.main);
    s.rotation.y = (i / 5) * Math.PI * 2;
    s.position.set(Math.cos(-s.rotation.y) * r * 0.36, 0, Math.sin(-s.rotation.y) * r * 0.36);
    g.add(s);
  }
  return g;
}

function bolt(r: number, len: number, m: Mats): THREE.Object3D {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r * 1.8, r * 1.8, r * 1.2, 6), m.main, 0, len / 2 + r * 0.6, 0));
  g.add(mesh(new THREE.CylinderGeometry(r, r, len, 24), m.metal));
  const pts = Array.from({ length: 160 }, (_, i) => {
    const t = i / 159, a = t * Math.PI * 2 * Math.max(3, len / (r * 0.6));
    return new THREE.Vector3(Math.cos(a) * r, -len / 2 + t * len * 0.8, Math.sin(a) * r);
  });
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 320, r * 0.12, 6, false), m.metal));
  return g;
}

function coil(r: number, h: number, turns: number, m: Mats): THREE.Object3D {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r * 0.6, r * 0.6, h * 1.1, 24), m.dark));
  const pts = Array.from({ length: 300 }, (_, i) => {
    const t = i / 299, a = t * Math.PI * 2 * turns;
    return new THREE.Vector3(Math.cos(a) * r * 0.75, -h / 2 + t * h, Math.sin(a) * r * 0.75);
  });
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 600, r * 0.08, 8, false), m.copper));
  return g;
}

export function buildPart(name: PartName, o: Obj3, m: Mats): THREE.Object3D {
  const r = o.r ?? 1, n = o.n ?? 0, len = o.len ?? 2;
  switch (name) {
    case "gear": return gear(n || 16, r, o.h ?? r * 0.3, m);
    case "piston": return piston(o.r ?? 0.6, o.h ?? 0.9, m);
    case "conrod": return conrod(len, m);
    case "crankshaft": return crankshaft(n || 4, o.len ?? 3, m);
    case "valve": return valve(o.r ?? 0.35, o.len ?? 1.6, m);
    case "propeller": return bladed(n || 3, o.r ?? 1.5, (o.r ?? 1.5) * 0.28, 0.45, (o.r ?? 1.5) * 0.12, m, true);
    case "fan": return bladed(n || 18, r, r * 0.3, 0.6, r * 0.28, m, true);
    case "turbine": {
      const g = bladed(n || 28, r, r * 0.16, -0.5, r * 0.45, m, false);
      g.add(mesh(new THREE.CylinderGeometry(r * 0.5, r * 0.5, r * 0.1, 40), m.metal));
      return g;
    }
    case "wing": return wing(o.len ?? 4, o.r ?? 1, m);
    case "wheel": return wheel(r, o.h ?? r * 0.5, m);
    case "bolt": return bolt(o.r ?? 0.15, o.len ?? 1, m);
    case "nozzle": {
      const rr = o.r ?? 0.6, hh = o.h ?? 1.4;
      return lathe([[rr, -hh / 2], [rr * 0.55, -hh * 0.05], [rr * 0.75, hh / 2], [rr * 0.7, hh / 2], [rr * 0.5, -hh * 0.05], [rr * 0.95, -hh / 2]], m.main, 64);
    }
    case "tank": {
      const rr = o.r ?? 0.7, hh = Math.max(o.h ?? 2, rr * 2.2);
      const g = new THREE.Group();
      g.add(mesh(new THREE.CapsuleGeometry(rr, hh - rr * 2, 12, 40), m.main));
      g.add(mesh(new THREE.CylinderGeometry(rr * 0.15, rr * 0.15, rr * 0.4, 16), m.metal, 0, hh / 2 + rr * 0.1, 0));
      return g;
    }
    case "battery": {
      const rr = o.r ?? 0.35, hh = o.h ?? 1.2, g = new THREE.Group();
      g.add(mesh(new THREE.CylinderGeometry(rr, rr, hh, 32), m.main));
      g.add(mesh(new THREE.CylinderGeometry(rr * 1.01, rr * 1.01, hh * 0.25, 32), m.dark, 0, -hh * 0.3, 0));
      g.add(mesh(new THREE.CylinderGeometry(rr * 0.3, rr * 0.3, hh * 0.08, 24), m.metal, 0, hh / 2 + hh * 0.04, 0));
      return g;
    }
    case "motor": {
      const rr = o.r ?? 0.6, hh = o.h ?? 1.2, g = new THREE.Group();
      g.add(mesh(new THREE.CylinderGeometry(rr, rr, hh, 40), m.main));
      for (let i = 0; i < 12; i++) {
        const f = mesh(new THREE.BoxGeometry(rr * 0.12, hh * 0.9, rr * 0.25), m.main);
        const a = (i / 12) * Math.PI * 2;
        f.position.set(Math.cos(a) * rr, 0, Math.sin(a) * rr);
        f.rotation.y = -a;
        g.add(f);
      }
      g.add(mesh(new THREE.CylinderGeometry(rr * 1.05, rr * 1.05, hh * 0.1, 40), m.metal, 0, hh / 2, 0));
      g.add(mesh(new THREE.CylinderGeometry(rr * 0.1, rr * 0.1, hh * 0.6, 16), m.metal, 0, hh * 0.75, 0));
      return g;
    }
    case "magnet": {
      const rr = o.r ?? 1, g = new THREE.Group(), t = rr * 0.28;
      g.add(mesh(new THREE.TorusGeometry(rr, t, 16, 48, Math.PI), m.dark));
      for (const [x, mat] of [[rr, m.red], [-rr, m.blue]] as const) g.add(mesh(new THREE.CylinderGeometry(t, t, rr, 24), mat, x, -rr / 2, 0));
      return g;
    }
    case "lens": {
      const rr = o.r ?? 1;
      return lathe([[0, -rr * 0.22], [rr * 0.5, -rr * 0.17], [rr, 0], [rr * 0.5, rr * 0.17], [0, rr * 0.22]], m.glass, 64);
    }
    case "coil": return coil(o.r ?? 0.5, o.h ?? 1.5, n || 10, m);
    case "pipe": {
      const pts = (o.pts ?? []).map((p) => new THREE.Vector3(...p));
      return new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.min(160, pts.length * 12), o.r ?? 0.15, 16, false), m.main);
    }
  }
}

/** The motion a part's "move" asks for, in the part's own frame (axis y). */
export function partMotion(o: Obj3): Motion3 | undefined {
  const period = o.period ?? 2;
  if (o.move === "spin") return { type: "rotate", axis: "y", period, direction: 1 };
  if (o.move === "pump") {
    const a = o.amp ?? 0.6;
    return { type: "keyframes", period, mode: "pingpong", frames: [{ t: 0, p: [0, -a / 2, 0], rot: [0, 0, 0] }, { t: 1, p: [0, a / 2, 0], rot: [0, 0, 0] }] };
  }
  if (o.move === "swing") return { type: "keyframes", period, mode: "pingpong", frames: [{ t: 0, p: [0, 0, 0], rot: [0, 0, -25] }, { t: 1, p: [0, 0, 0], rot: [0, 0, 25] }] };
  return undefined;
}
