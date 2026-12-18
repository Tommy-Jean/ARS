// 3D scenes on a board: the model describes objects (spheres, boxes, bonds, helices, orbits,
// surfaces, labels...), three.js renders them, and they appear one by one while ARS talks.
// You can drag to rotate and scroll to zoom.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Color, Obj3, V3 } from "./protocol";
import { safeFunction } from "./plot";

const HEX: Record<Color, number> = {
  orange: 0xff9a2e, amber: 0xffc857, red: 0xff5a3c, blue: 0x6cb6ff, green: 0x7ddc8c, white: 0xffeedd, dim: 0x8a6a50,
};

const vec = (v?: V3, d: V3 = [0, 0, 0]) => new THREE.Vector3(...(v ?? d));

function material(o: Obj3): THREE.MeshStandardMaterial {
  const style = {
    matte: [0.85, 0.05, 1], metal: [0.30, 0.72, 1], gloss: [0.18, 0.15, 1], glass: [0.18, 0.05, 0.28],
  }[o.finish ?? "matte"];
  const opacity = o.opacity ?? style[2];
  return new THREE.MeshStandardMaterial({
    color: HEX[o.c], roughness: o.finish ? style[0] : 0.42, metalness: o.finish ? style[1] : 0.12, wireframe: !!o.wire,
    transparent: opacity < 1, opacity, depthWrite: opacity >= 1, side: THREE.DoubleSide,
  });
}

function between(from: V3, to: V3, radius: number, mat: THREE.Material): THREE.Mesh {
  const a = vec(from);
  const b = vec(to);
  const len = a.distanceTo(b) || 0.001;
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 20), mat);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return mesh;
}

function label(text: string, color: Color): THREE.Sprite {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  const font = '600 44px "Cascadia Mono", Consolas, monospace';
  ctx.font = font;
  c.width = Math.ceil(ctx.measureText(text).width) + 28;
  c.height = 64;
  ctx.font = font;
  ctx.fillStyle = "rgba(12,7,3,0.78)";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = `#${HEX[color].toString(16).padStart(6, "0")}`;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 14, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const h = 0.42;
  sprite.scale.set((h * c.width) / c.height, h, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function build(o: Obj3): THREE.Object3D | null {
  const mat = material(o);
  let obj: THREE.Object3D;
  switch (o.type) {
    case "sphere": obj = new THREE.Mesh(new THREE.SphereGeometry(o.r ?? 0.5, 40, 28), mat); break;
    case "box": obj = new THREE.Mesh(new THREE.BoxGeometry(...(o.size ?? [1, 1, 1])), mat); break;
    case "cylinder": obj = new THREE.Mesh(new THREE.CylinderGeometry(o.r ?? 0.5, o.r ?? 0.5, o.h ?? 1, 40), mat); break;
    case "cone": obj = new THREE.Mesh(new THREE.ConeGeometry(o.r ?? 0.5, o.h ?? 1, 40), mat); break;
    case "tube": {
      const r = o.r ?? 1, inner = o.inner ?? r * 0.72, h = o.h ?? 1;
      const profile = [[inner,-h/2],[r,-h/2],[r,h/2],[inner,h/2],[inner,-h/2]].map(([x,y]) => new THREE.Vector2(x,y));
      const arc = (o.arc ?? 360) * Math.PI / 180;
      obj = new THREE.Mesh(new THREE.LatheGeometry(profile, 64, (2 * Math.PI - arc) / 2, arc), mat);
      break;
    }
    case "torus": obj = new THREE.Mesh(new THREE.TorusGeometry(o.r ?? 1, o.tube ?? (o.r ?? 1) * 0.25, 20, 80), mat); break;
    case "plane": {
      const [w, , d] = o.size ?? [6, 0, 6];
      obj = new THREE.Mesh(new THREE.PlaneGeometry(w, d || w), mat);
      obj.rotation.x = -Math.PI / 2;
      break;
    }
    case "bond": return between(o.from!, o.to!, o.r ?? 0.08, mat);
    case "arrow": {
      const a = vec(o.from);
      const b = vec(o.to);
      const len = a.distanceTo(b) || 0.001;
      return new THREE.ArrowHelper(b.clone().sub(a).normalize(), a, len, HEX[o.c], Math.min(0.5, len * 0.25), Math.min(0.3, len * 0.15));
    }
    case "line": {
      const g = new THREE.BufferGeometry().setFromPoints(o.pts!.map((p) => vec(p)));
      return new THREE.Line(g, new THREE.LineBasicMaterial({ color: HEX[o.c] }));
    }
    case "orbit": {
      const r = o.r ?? 2;
      const pts = Array.from({ length: 129 }, (_, i) => new THREE.Vector3(Math.cos((i / 128) * Math.PI * 2) * r, 0, Math.sin((i / 128) * Math.PI * 2) * r));
      obj = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: HEX[o.c], dashSize: 0.18, gapSize: 0.12 }));
      (obj as THREE.Line).computeLineDistances();
      break;
    }
    case "helix": {
      const r = o.r ?? 1;
      const h = o.h ?? 4;
      const turns = o.turns ?? 3;
      const pts = Array.from({ length: 200 }, (_, i) => {
        const t = i / 199;
        const a = t * turns * Math.PI * 2;
        return new THREE.Vector3(Math.cos(a) * r, t * h - h / 2, Math.sin(a) * r);
      });
      obj = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 400, o.tube ?? 0.07, 10, false), mat);
      break;
    }
    case "surface": {
      const fn = safeFunction(o.f!, ["x", "y"]);
      if (!fn) return null;
      const n = 60;
      const [x0, x1] = o.x!;
      const [y0, y1] = o.y!;
      const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0, n, n);
      const pos = g.attributes.position;
      const colors: number[] = [];
      let lo = Infinity;
      let hi = -Infinity;
      const zs: number[] = [];
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) + (x0 + x1) / 2;
        const y = pos.getY(i) + (y0 + y1) / 2;
        let z = fn({ x, y });
        if (!Number.isFinite(z)) z = 0;
        z = Math.max(-20, Math.min(20, z));
        zs.push(z);
        lo = Math.min(lo, z);
        hi = Math.max(hi, z);
      }
      const base = new THREE.Color(HEX.dim);
      const top = new THREE.Color(HEX[o.c]);
      zs.forEach((z, i) => {
        pos.setZ(i, z);
        const c = base.clone().lerp(top, hi > lo ? (z - lo) / (hi - lo) : 1);
        colors.push(c.r, c.g, c.b);
      });
      g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
      g.computeVertexNormals();
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide, wireframe: !!o.wire });
      obj = new THREE.Mesh(g, m);
      obj.rotation.x = -Math.PI / 2; // z = f(x, y) points up
      break;
    }
    case "label": {
      const s = label(o.t!, o.c === "orange" ? "white" : o.c);
      s.position.copy(vec(o.p));
      return s;
    }
    default:
      return null;
  }
  obj.position.copy(vec(o.p));
  if (o.rot) obj.rotation.set(...(o.rot.map((d) => (d * Math.PI) / 180) as V3));
  return obj;
}

export class Scene3D {
  readonly el: HTMLDivElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.05, 500);
  private controls: OrbitControls;
  private items: { obj: THREE.Object3D; scale: THREE.Vector3 }[] = [];
  private raf = 0;

  constructor(objects: Obj3[], camera: V3 | undefined, spin: boolean) {
    this.el = document.createElement("div");
    this.el.className = "scene3d";
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.el.appendChild(this.renderer.domElement);

    this.scene.add(new THREE.HemisphereLight(0xffe6c8, 0x1a0d04, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(5, 8, 6);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xff9a2e, 1.2);
    rim.position.set(-6, 2, -5);
    this.scene.add(rim);

    for (const o of objects) {
      const obj = build(o);
      if (!obj) continue;
      this.items.push({ obj, scale: obj.scale.clone() });
      obj.visible = false;
      this.scene.add(obj);
    }

    // Frame everything: aim at the middle, back off far enough to see it all.
    const box = new THREE.Box3();
    for (const { obj } of this.items) box.expandByObject(obj);
    const centre = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const radius = box.isEmpty() ? 3 : Math.max(0.5, box.getSize(new THREE.Vector3()).length() / 2);
    if (camera) this.camera.position.set(...camera);
    else this.camera.position.copy(centre).add(new THREE.Vector3(0.9, 0.65, 1.25).normalize().multiplyScalar(radius * 2.6));
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(centre);
    this.controls.enableDamping = true;
    this.controls.autoRotate = spin;
    this.controls.autoRotateSpeed = 1.1;
    this.controls.addEventListener("start", () => (this.controls.autoRotate = false)); // the user takes over
    this.controls.update();

    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  /** Place the scene over the board, in CSS pixels. */
  place(x: number, y: number, w: number, h: number): void {
    Object.assign(this.el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    this.renderer.setSize(Math.max(1, w), Math.max(1, h), false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** Show objects in order as f goes 0 -> 1; each one grows in. */
  reveal(f: number): void {
    const n = this.items.length;
    const pos = f * n;
    this.items.forEach((it, i) => {
      const local = Math.max(0, Math.min(1, pos - i));
      it.obj.visible = local > 0;
      const e = 1 - (1 - local) ** 3;
      it.obj.scale.copy(it.scale).multiplyScalar(Math.max(0.001, e));
    });
  }

  get count(): number {
    return this.items.length;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) {
        (mat as THREE.MeshStandardMaterial).map?.dispose();
        mat.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.el.remove();
  }
}
