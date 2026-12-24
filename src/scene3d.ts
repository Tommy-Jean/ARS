// 3D scenes on a board: the model describes objects (spheres, boxes, bonds, helices, orbits,
// surfaces, labels...), three.js renders them, and they appear one by one while ARS talks.
// You can drag to rotate and scroll to zoom.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Color, Obj3, V3 } from "./protocol";
import { safeFunction } from "./plot";
import { motionPose, type Axis, type Group3, type Motion3, type Section3 } from "./motion3d";
import { buildPart, partMaterials, partMotion } from "./parts3d";
import { tlog } from "./testlog";

// --- WebGL renderers: made once per window and reused ----------------------------------------
// Each 3D view used to create its own WebGL renderer and destroy it (forceContextLoss) when it was
// replaced. On Ubuntu with an NVIDIA driver, WebKitGTK's web process crashed inside the driver
// (libnvidia-eglcore, SIGSEGV) after a few "add more detail" requests, each of which built a new
// model and threw the old context away. Now a window keeps at most two renderers and reuses them.
const spare: THREE.WebGLRenderer[] = [];
let renderersMade = 0;
/** After a crash, ARS draws 3D more simply (no antialiasing, 1x pixels) for good. */
export const safe3d = (): boolean => { try { return localStorage.getItem("ars.safe3d") === "1"; } catch { return false; } };
export function takeRenderer(): THREE.WebGLRenderer {
  const reused = spare.pop();
  const r = reused ?? new THREE.WebGLRenderer({ antialias: !safe3d(), alpha: true, powerPreference: "default" });
  if (!reused) {
    renderersMade++;
    r.domElement.addEventListener("webglcontextlost", () => tlog("3d", "WebGL context LOST"));
    r.domElement.addEventListener("webglcontextrestored", () => tlog("3d", "WebGL context restored"));
    if (renderersMade === 1) {
      const gl = r.getContext();
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      tlog("3d", `WebGL ready: ${dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)} · ${safe3d() ? "safe mode (no antialiasing)" : "antialiasing on"}`);
    } else tlog("3d", `WebGL renderer #${renderersMade} made in this window`);
  }
  r.setPixelRatio(safe3d() ? 1 : Math.min(1.5, window.devicePixelRatio || 1));
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.NoToneMapping;
  r.toneMappingExposure = 1;
  r.setClearColor(0x000000, 0);
  return r;
}
/** A view is done with its renderer: keep it for the next view (never force-lose the context). */
export function giveBackRenderer(r: THREE.WebGLRenderer): void {
  r.setAnimationLoop(null);
  r.domElement.remove();
  r.renderLists.dispose();
  if (spare.length < 2) spare.push(r);
  else r.dispose();
}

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
    color: o.hex ?? HEX[o.c], roughness: o.finish ? style[0] : 0.42, metalness: o.finish ? style[1] : 0.12, wireframe: !!o.wire,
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

/** Closed cross-section loft in local Y, supporting airfoils, organ shapes, nozzles, etc. */
export function loftGeometry(sections: Section3[]): THREE.BufferGeometry {
  const n=sections[0].pts.length, positions:number[]=[], indices:number[]=[];
  for(const s of sections) for(const [x,z] of s.pts) positions.push(x,s.y,z);
  for(let j=0;j<sections.length-1;j++) for(let i=0;i<n;i++){
    const a=j*n+i,b=j*n+(i+1)%n,c=b+n,d=a+n;
    indices.push(a,b,d,b,c,d);
  }
  // Separate cap vertices preserve the sharp edge of the profile.
  for(const j of [0,sections.length-1]){
    const s=sections[j],base=positions.length/3;
    for(const [x,z] of s.pts) positions.push(x,s.y,z);
    const triangles=THREE.ShapeUtils.triangulateShape(s.pts.map(([x,z])=>new THREE.Vector2(x,z)),[]);
    for(const [a,b,c] of triangles) indices.push(base+a,base+(j===0?b:c),base+(j===0?c:b));
  }
  const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));g.setIndex(indices);g.computeVertexNormals();return g;
}
const axisVec=(a:Axis)=>new THREE.Vector3(a==="x"?1:0,a==="y"?1:0,a==="z"?1:0);
const radians=(v:V3)=>v.map(d=>d*Math.PI/180) as V3;

function build(o: Obj3): THREE.Object3D | null {
  const mat = material(o);
  let obj: THREE.Object3D;
  switch (o.type) {
    case "loft": obj=new THREE.Mesh(loftGeometry(o.sections!),mat);break;
    case "sweep": obj=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(o.pts!.map(p=>vec(p))),Math.min(128,o.pts!.length*8),o.r??.1,12,false),mat);break;
    case "sphere": obj = new THREE.Mesh(new THREE.SphereGeometry(o.r ?? 0.5, 40, 28), mat); break;
    case "ellipsoid": {
      const [w,h,d]=o.size!;const g=new THREE.SphereGeometry(0.5,48,32);g.scale(w,h,d);
      obj=new THREE.Mesh(g,mat);break;
    }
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
      mat.dispose();
      const a = vec(o.from);
      const b = vec(o.to);
      const len = a.distanceTo(b) || 0.001;
      return new THREE.ArrowHelper(b.clone().sub(a).normalize(), a, len, HEX[o.c], Math.min(0.5, len * 0.25), Math.min(0.3, len * 0.15));
    }
    case "line": {
      mat.dispose();
      const g = new THREE.BufferGeometry().setFromPoints(o.pts!.map((p) => vec(p)));
      return new THREE.Line(g, new THREE.LineBasicMaterial({ color: HEX[o.c] }));
    }
    case "orbit": {
      mat.dispose();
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
      mat.dispose();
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
      mat.dispose();
      const s = label(o.t!, o.c === "orange" ? "white" : o.c);
      s.position.copy(vec(o.p));
      return s;
    }
    default:
      mat.dispose();
      return null;
  }
  obj.position.copy(vec(o.p));
  if (o.rot) obj.rotation.set(...(o.rot.map((d) => (d * Math.PI) / 180) as V3));
  return obj;
}

/** Where a name points on its object: the middle of the object, in the object's own space (so it follows it as it moves). */
function anchorOf(obj:THREE.Object3D):THREE.Vector3|null{
  obj.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(obj);
  if(box.isEmpty())return null;
  return obj.worldToLocal(box.getCenter(new THREE.Vector3()));
}

/** A name beside the model, with a thin line to the part it names. */
type Callout = { text: string; key: string; color: Color; anchor: THREE.Object3D; at: THREE.Vector3; el: HTMLDivElement; w: number; x: number; y: number; ax: number; ay: number; shown: boolean; hot: number };
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** --u, set by readable.ts: labels grow with the screen. */
const pageScale=()=>Number(document.documentElement.style.getPropertyValue("--u"))||1;

export class Scene3D {
  readonly el: HTMLDivElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.05, 500);
  private controls: OrbitControls;
  private items: { obj: THREE.Object3D; scale: THREE.Vector3 }[] = [];
  private raf = 0;
  private view = document.createElement("div");
  private motions: { group: THREE.Group; spec: Group3; motion: Motion3 }[] = [];
  private flows: { curve: THREE.CatmullRomCurve3; particles: THREE.Mesh[]; period: number }[] = [];
  private elapsed = 0;
  private rate = 1;
  private paused = false;
  private revealed = false;
  private timeLabel?: HTMLOutputElement;
  private callouts: Callout[] = [];
  private labelLayer = document.createElement("div");
  private lines = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  private viewW = 1;
  private viewH = 1;

  constructor(objects: Obj3[], camera: V3 | undefined, spin: boolean, groups: Group3[] = []) {
    this.el = document.createElement("div");
    this.el.className = "scene3d";
    this.renderer = takeRenderer();
    this.view.className="scene3d-view";
    this.labelLayer.className="scene-labels";this.lines.setAttribute("class","scene-label-lines");
    this.view.append(this.renderer.domElement,this.lines,this.labelLayer);this.el.append(this.view);

    this.scene.add(new THREE.HemisphereLight(0xffe6c8, 0x1a0d04, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(5, 8, 6);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xff9a2e, 1.2);
    rim.position.set(-6, 2, -5);
    this.scene.add(rim);

    const parents=new Map<string,THREE.Group>();
    for(const spec of groups){
      const g=new THREE.Group();g.position.copy(vec(spec.p));g.rotation.set(...radians(spec.rot));
      (spec.parent?parents.get(spec.parent)??this.scene:this.scene).add(g);parents.set(spec.id,g);
      if(spec.motion)this.motions.push({group:g,spec,motion:spec.motion});
    }
    for (const o of objects) {
      let obj:THREE.Object3D|null;
      if(o.type==="flow"){
        const group=new THREE.Group(),curve=new THREE.CatmullRomCurve3(o.pts!.map(p=>vec(p)));
        const geom=new THREE.SphereGeometry(o.r??.065,12,8);
        const mat=new THREE.MeshBasicMaterial({color:o.hex??HEX[o.c],transparent:true,opacity:o.opacity??.85});
        const particles=Array.from({length:o.count??12},(_,i)=>{
          const particle=new THREE.Mesh(geom,mat);particle.position.copy(curve.getPointAt(i/(o.count??12)));group.add(particle);return particle;
        });
        this.flows.push({curve,particles,period:o.period??3});obj=group;
      }else if(o.type==="part")obj=this.part(o);
      else if(o.type==="label"){
        // A free-standing name: a point in space with a callout.
        const at=new THREE.Object3D();at.position.copy(vec(o.p));
        this.addCallout(o.t!,o.c,at,new THREE.Vector3());
        (o.group?parents.get(o.group)??this.scene:this.scene).add(at);
        this.items.push({obj:at,scale:at.scale.clone()});at.visible=false;
        continue;
      }
      else obj=build(o);
      if (!obj) continue;
      // A name on any object becomes a callout beside the model, with a line to the object.
      if(o.t){const at=anchorOf(obj);if(at)this.addCallout(o.t,o.c,obj,at);}
      if(o.repeat){
        const copies=new THREE.Group(),centre=vec(o.repeat.center),axis=axisVec(o.repeat.axis);
        for(let i=0;i<o.repeat.count;i++){
          // Rotate whole copies around a common local pivot, not their own centres.
          const pivot=new THREE.Group();pivot.position.copy(centre);pivot.setRotationFromAxisAngle(axis,i*2*Math.PI/o.repeat.count);
          const offset=new THREE.Group();offset.position.copy(centre).multiplyScalar(-1);
          offset.add(i===0?obj:obj.clone(true));pivot.add(offset);copies.add(pivot);
        }
        obj=copies;
      }
      this.items.push({ obj, scale: obj.scale.clone() });
      obj.visible = false;
      (o.group?parents.get(o.group)??this.scene:this.scene).add(obj);
    }
    // Motion belongs to the objects, not the orbit camera. Static scenes retain their old behavior.
    if(this.motions.length||this.flows.length){
      this.el.classList.add("animated-scene");this.addPlaybackControls();
    }
    this.scene.updateMatrixWorld(true);
    // Frame everything: aim at the middle, back off far enough to see it all.
    const box = new THREE.Box3();
    for (const { obj } of this.items) box.expandByObject(obj);
    const centre = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    const radius = box.isEmpty() ? 3 : Math.max(0.5, box.getSize(new THREE.Vector3()).length() / 2);
    if (camera) this.camera.position.set(...camera);
    // Far enough that the whole model fits, with room at the sides for the names.
    else this.camera.position.copy(centre).add(new THREE.Vector3(0.9, 0.65, 1.25).normalize().multiplyScalar(radius * (this.callouts.length ? 2.35 : 2.2)));
    this.box.copy(box);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(centre);
    this.controls.enableDamping = true;
    this.controls.autoRotate = spin;
    this.controls.autoRotateSpeed = 1.1;
    this.controls.addEventListener("start", () => (this.controls.autoRotate = false)); // the user takes over
    this.controls.update();

    let last=performance.now();
    const loop = (now:number) => {
      this.raf = requestAnimationFrame(loop);
      const dt=Math.min(.1,Math.max(0,(now-last)/1000));last=now;
      if(this.revealed&&!this.paused)this.elapsed+=dt*this.rate;
      if(this.motions.length||this.flows.length)this.animateParts();
      if (document.hidden) return; // a hidden window draws nothing
      // Redraw at most 30 times a second, and only when something changed. A finished, still model used
      // to be redrawn at the screen's full rate forever (Tommy's laptop fan, 2026-12-23).
      if (now - this.drawnAt < 31) return;
      const camera = this.controls.update();
      const moving = !this.revealed || (!this.paused && (this.motions.length > 0 || this.flows.length > 0));
      const glowing = this.callouts.some((c) => now - c.hot < 2800);
      if (!camera && !moving && !glowing && !this.dirty && this.drawnAt) return;
      this.drawnAt = now;
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
      this.updateCallouts(now);
    };
    this.raf=requestAnimationFrame(loop);
  }

  private box = new THREE.Box3();
  private drawnAt = 0;
  private u = 1;
  /** Something changed outside the animation (size, restart, speed): draw once more. */
  private dirty = true;

  private addCallout(text:string,c:Color,anchor:THREE.Object3D,at:THREE.Vector3){
    if(this.callouts.length>=24)return;
    const color=c==="orange"||c==="dim"?"amber":c;
    const el=document.createElement("div");el.className="scene-label";el.textContent=text;
    el.style.setProperty("--ink",`#${HEX[color].toString(16).padStart(6,"0")}`);
    this.labelLayer.append(el);
    this.callouts.push({text,key:slug(text),color,anchor,at,el,w:0,x:0,y:0,ax:0,ay:0,shown:false,hot:0});
  }

  /** ARS says {piston}: make the callout of that part glow. True if this model has it. */
  pointAt(id:string):boolean{
    const k=slug(id);if(!k)return false;
    // Partial matches only for real words: "c" must not light up the Crankshaft (Tommy's log 2026-12-19).
    const c=this.callouts.find(c=>c.key===k)??(k.length>=4?this.callouts.find(c=>(c.key.length>=4&&(c.key.includes(k)||k.includes(c.key)))):undefined);
    if(!c)return false;
    c.hot=performance.now();return true;
  }

  /** Put the names in two columns just outside the model (left and right), never on top of each other. */
  private updateCallouts(now:number){
    if(!this.callouts.length)return;
    const w=this.viewW,h=this.viewH,u=this.u;
    const toScreen=(v:THREE.Vector3)=>{const p=v.clone().project(this.camera);return {x:(p.x+1)*w/2,y:(1-p.y)*h/2,front:p.z<1};};
    // The model's outline on screen.
    let x0=Infinity,x1=-Infinity;
    if(!this.box.isEmpty()){
      const {min,max}=this.box;
      for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z]){const p=toScreen(new THREE.Vector3(x,y,z));x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);}
    }
    const mid=Number.isFinite(x0)?(x0+x1)/2:w/2;
    const sides:{left:Callout[];right:Callout[]}={left:[],right:[]};
    for(const c of this.callouts){
      let vis=true;for(let o:THREE.Object3D|null=c.anchor;o;o=o.parent)if(!o.visible){vis=false;break;}
      const p=toScreen(c.anchor.localToWorld(c.at.clone()));
      c.shown=vis&&p.front;
      if(!c.shown){c.el.style.display="none";continue;}
      c.el.style.display="";
      if(!c.w)c.w=c.el.offsetWidth||c.text.length*8.4*u+16;
      c.ax=p.x;c.ay=p.y;
      (p.x<mid?sides.left:sides.right).push(c);
    }
    const rowH=24*u,pad=6;
    const lay=(list:Callout[],left:boolean)=>{
      list.sort((a,b)=>a.ay-b.ay);
      let y=pad;
      for(const c of list){c.y=Math.max(y,Math.min(h-rowH-pad,c.ay-rowH/2));y=c.y+rowH+3;}
      // Pushed off the bottom: shift the column up.
      const over=list.length?list[list.length-1].y+rowH+pad-h:0;
      if(over>0)for(const c of list)c.y=Math.max(pad,c.y-over);
      for(const c of list){
        const room=left?(Number.isFinite(x0)?x0-16:w/2):(Number.isFinite(x1)?w-x1-16:w/2);
        c.x=left?(room>=c.w?x0-16-c.w:pad):(room>=c.w?x1+16:w-c.w-pad);
        c.x=Math.max(pad,Math.min(w-c.w-pad,c.x));
      }
    };
    lay(sides.left,true);lay(sides.right,false);
    let svg="";
    for(const c of this.callouts){
      if(!c.shown)continue;
      const hot=now-c.hot<2600;
      c.el.style.transform=`translate(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px)`;
      c.el.classList.toggle("hot",hot);
      const ex=c.ax<c.x?c.x:c.x+c.w,ey=c.y+rowH/2;
      const ink=`#${HEX[c.color].toString(16).padStart(6,"0")}`;
      svg+=`<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${c.ax.toFixed(1)}" y2="${c.ay.toFixed(1)}" stroke="${ink}" stroke-width="${hot?2:1}" stroke-opacity="${hot?1:.7}"/><circle cx="${c.ax.toFixed(1)}" cy="${c.ay.toFixed(1)}" r="${hot?4:2.5}" fill="${ink}"/>`;
    }
    this.lines.innerHTML=svg;
  }

  /** Draw this view (model, names and lines) onto a canvas, for the test log's pictures. */
  drawInto(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number){
    this.controls.update();this.renderer.render(this.scene,this.camera); // same task: the picture isn't cleared yet
    const gl=this.renderer.domElement;
    if(gl.width&&gl.height)ctx.drawImage(gl,x,y,w,h*(this.view.clientHeight/Math.max(1,this.el.clientHeight)));
    const k=w/Math.max(1,this.viewW);
    ctx.save();ctx.translate(x,y);ctx.scale(k,k);
    const u=this.u;ctx.font=`${14*u}px "Cascadia Mono", Consolas, monospace`;ctx.textBaseline="middle";
    for(const c of this.callouts){
      if(!c.shown)continue;
      const ink=`#${HEX[c.color].toString(16).padStart(6,"0")}`;
      ctx.strokeStyle=ink;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(c.ax<c.x?c.x:c.x+c.w,c.y+12*u);ctx.lineTo(c.ax,c.ay);ctx.stroke();
      ctx.fillStyle="rgba(12,7,3,0.85)";ctx.fillRect(c.x,c.y,c.w,24*u);
      ctx.fillStyle=ink;ctx.fillText(c.text,c.x+7,c.y+12.5*u);
    }
    ctx.restore();
  }

  /** A library part: placed, turned and scaled as asked, with its own motion inside. */
  private part(o:Obj3):THREE.Object3D|null{
    if(!o.name)return null;
    const outer=new THREE.Group();outer.position.copy(vec(o.p));
    if(o.rot)outer.rotation.set(...radians(o.rot));
    outer.scale.setScalar(o.s??1);
    const inner=buildPart(o.name,o,partMaterials(material(o)));
    const motion=partMotion(o);
    if(motion){
      const moving=new THREE.Group();moving.add(inner);outer.add(moving);
      this.motions.push({group:moving,spec:{id:"part",p:[0,0,0],rot:[0,0,0],motion},motion});
    }else outer.add(inner);
    return outer;
  }

  private animateParts(){
    for(const {group,spec,motion} of this.motions){const pose=motionPose(motion,this.elapsed);group.position.set(...spec.p.map((n,i)=>n+pose.p[i]) as V3);group.rotation.set(...radians(spec.rot.map((n,i)=>n+pose.rot[i]) as V3));}
    for(const {curve,particles,period} of this.flows)particles.forEach((part,i)=>part.position.copy(curve.getPointAt((this.elapsed/period+i/particles.length)%1)));
    if(this.timeLabel)this.timeLabel.textContent=this.elapsed.toFixed(1)+" s";
  }

  private addPlaybackControls(){
    const footer=document.createElement("div");footer.className="scene-motion-controls";
    const play=document.createElement("button");play.type="button";play.textContent="Pause";play.onclick=()=>{this.paused=!this.paused;play.textContent=this.paused?"Play":"Pause";};
    const reset=document.createElement("button");reset.type="button";reset.textContent="Restart";reset.onclick=()=>{this.dirty=true;this.elapsed=0;this.animateParts();};
    const label=document.createElement("label");label.textContent="Speed ";
    const speed=document.createElement("select");speed.setAttribute("aria-label","Animation speed");
    for(const n of [.25,.5,1,1.5,2]){const opt=document.createElement("option");opt.value=String(n);opt.textContent=n+"×";opt.selected=n===1;speed.append(opt);}
    speed.onchange=()=>{this.rate=Number(speed.value);};label.append(speed);
    this.timeLabel=document.createElement("output");this.timeLabel.className="scene-time";this.timeLabel.textContent="0.0 s";
    footer.append(play,reset,label,this.timeLabel);this.el.append(footer);
  }

  /** Place the scene over the board, in CSS pixels. */
  place(x: number, y: number, w: number, h: number): void {
    Object.assign(this.el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    const ww=Math.max(1,this.view.clientWidth),hh=Math.max(1,this.view.clientHeight);
    this.renderer.setSize(ww,hh,false);
    this.viewW=ww;this.viewH=hh;
    this.lines.setAttribute("viewBox",`0 0 ${ww} ${hh}`);
    this.dirty=true;
    // Names a little smaller in a short window, so they don't cover the model.
    const u=pageScale()*(hh<290?.86:1);
    if(u!==this.u){this.u=u;this.el.style.setProperty("--u",String(u));for(const c of this.callouts)c.w=0;}
    this.camera.aspect = ww / hh;
    this.camera.updateProjectionMatrix();
  }

  /** Show objects in order as f goes 0 -> 1; each one grows in. */
  reveal(f: number): void {
    this.dirty = true;
    this.revealed=f>=1;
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
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if(m.geometry)geometries.add(m.geometry);
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) {
        materials.add(mat);
      }
    });
    for(const geometry of geometries)geometry.dispose();
    for(const mat of materials){(mat as THREE.MeshStandardMaterial).map?.dispose();mat.dispose();}
    giveBackRenderer(this.renderer);
    this.el.remove();
  }
}
