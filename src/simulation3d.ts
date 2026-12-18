// Offline, deterministic teaching simulations: no model-generated JavaScript or asset URLs.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ENGINE_PHASES, type EnginePhase, type SimulationCmd } from "./protocol";
import { engineState, phaseStart, pendulumPeriod } from "./simulation-physics";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e;
};
const material = (color: number, metalness = 0.25, roughness = 0.4) => new THREE.MeshStandardMaterial({ color, metalness, roughness, side: THREE.DoubleSide });
const steel = () => material(0xb8becb, 0.5, 0.29);
const V = (x=0,y=0,z=0) => new THREE.Vector3(x,y,z);
function mesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, mat: THREE.Material, x=0,y=0,z=0) {
  const m = new THREE.Mesh(geometry,mat); m.position.set(x,y,z); parent.add(m); return m;
}
function cylinder(parent: THREE.Object3D, r: number, h: number, mat: THREE.Material, x=0,y=0,z=0) {
  return mesh(parent,new THREE.CylinderGeometry(r,r,h,48),mat,x,y,z);
}
function ring(parent: THREE.Object3D, inside: number, outside: number, height: number, mat: THREE.Material, y: number, cut=0) {
  const profile = [[inside,-height/2],[outside,-height/2],[outside,height/2],[inside,height/2],[inside,-height/2]].map(([r,h])=>new THREE.Vector2(r,h));
  const c = mesh(parent,new THREE.LatheGeometry(profile,72,cut/2,2*Math.PI-cut),mat,0,y,0);
  if (cut) {
    // Flat cross-section faces at the edges of the open front.
    for (const a of [cut/2,2*Math.PI-cut/2]) {
      const face = mesh(parent,new THREE.BoxGeometry(outside-inside,height,0.025),mat,Math.sin(a)*(inside+outside)/2,y,Math.cos(a)*(inside+outside)/2);
      face.rotation.y = Math.PI/2 - a;
    }
  }
  return c;
}
function link(obj: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  const delta=b.clone().sub(a); obj.position.copy(a).add(b).multiplyScalar(0.5);
  obj.quaternion.setFromUnitVectors(V(0,1,0),delta.clone().normalize());
  obj.scale.y=delta.length();
}
function sphere(parent: THREE.Object3D, r: number, mat: THREE.Material,x=0,y=0,z=0) {
  return mesh(parent,new THREE.SphereGeometry(r,24,16),mat,x,y,z);
}
function label(parent: THREE.Object3D, text: string, color: string, x: number,y: number,z: number) {
  const c=document.createElement("canvas"),ctx=c.getContext("2d")!;
  c.width=320; c.height=68;ctx.fillStyle="#10151c";ctx.fillRect(0,0,320,68);
  ctx.strokeStyle=color;ctx.lineWidth=3;ctx.strokeRect(2,2,316,64);
  ctx.fillStyle=color;ctx.font="600 32px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(text,160,34);
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:t,depthTest:false,transparent:true}));s.scale.set(1.45,.31,1);s.position.set(x,y,z);s.renderOrder=30;parent.add(s);
}
const PHASE_TEXT: Record<EnginePhase,{name:string;action:string;valves:string;detail:string;color:string}> = {
  intake:{name:"Intake",action:"Piston moves down",valves:"Intake open · Exhaust closed",detail:"Fresh air–fuel mixture enters the cylinder.",color:"#75c9ff"},
  compression:{name:"Compression",action:"Piston moves up",valves:"Both valves closed",detail:"The trapped mixture is squeezed into a small volume.",color:"#abbfff"},
  power:{name:"Power",action:"Piston moves down",valves:"Both valves closed",detail:"A spark ignites the mixture. Expanding gas drives the piston.",color:"#ffb45d"},
  exhaust:{name:"Exhaust",action:"Piston moves up",valves:"Intake closed · Exhaust open",detail:"Spent gas is pushed out of the cylinder.",color:"#ff8b75"},
};

class EngineModel {
  readonly group = new THREE.Group();
  private crank = new THREE.Group();
  private piston = new THREE.Group();
  private intake = new THREE.Group();
  private exhaust = new THREE.Group();
  private rod: THREE.Mesh;
  private chamber: THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
  private spark: THREE.Mesh;
  private particles: THREE.Mesh[]=[];
  private flowMaterial=material(0x75c9ff,0.1,0.24);
  constructor() {
    const g=this.group, shell=material(0x788899,0.48,0.36), dark=material(0x404c5b,0.35,0.5), bright=steel(), copper=material(0xdba36a,0.52,0.28);
    const cut=2.28;
    ring(g,1.03,1.26,2.45,shell,2.34,cut);
    for(const y of [1.24,1.6,1.96,2.32,2.68,3.04,3.4]) ring(g,1.24,1.45,.11,dark,y,cut);
    ring(g,1.01,1.48,.22,bright,3.59,cut);
    ring(g,1.03,1.42,.18,bright,1.12,cut);
    // Head, valve seats and visible side ports.
    ring(g,.99,1.33,.38,shell,3.85,cut);
    const head=cylinder(g,1.3,.16,dark,0,4.1);head.position.z=-.12;
    const blue=material(0x2589ca,.25,.3), red=material(0xbb5b45,.28,.32);
    const port=(x:number,m:THREE.Material)=>{
      const tube=ring(g,.21,.32,.95,m,0);tube.rotation.z=Math.PI/2;tube.position.set(x,3.94,0);
      cylinder(g,.31,.12,m,x>0?x+.48:x-.48,3.94,0).rotation.z=Math.PI/2;
    };
    port(-1.62,blue);port(1.62,red);
    for(const x of [-.54,.54]) cylinder(g,.1,.28,dark,x,4.27,0);
    const valve=(group:THREE.Group,x:number,mat:THREE.Material)=>{
      group.position.set(x,3.48,.02);g.add(group);
      cylinder(group,.27,.105,mat);cylinder(group,.065,.79,bright,0,.42,0);
      cylinder(group,.14,.1,dark,0,.85,0);
      const pts=Array.from({length:95},(_,i)=>{const t=i/94,a=t*7*2*Math.PI;return V(x+.15*Math.cos(a),3.98+t*.48,.02+.15*Math.sin(a));});
      mesh(g,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),96,.022,7,false),bright);
    };
    valve(this.intake,-.54,blue); valve(this.exhaust,.54,red);
    cylinder(g,.1,.57,material(0xf5f0e5,.08,.36),0,4.34,.08);
    cylinder(g,.06,.32,copper,0,3.91,.08);
    this.spark=sphere(g,.16,new THREE.MeshBasicMaterial({color:0xffef9a}),0,3.36,.08);this.spark.visible=false;
    // Piston, rings, wrist pin and crankshaft components.
    g.add(this.piston); cylinder(this.piston,1.0,.48,bright,0,.08,0);
    cylinder(this.piston,1.01,.13,copper,0,.32,0);
    for(const y of [.18,.02,-.13]) ring(this.piston,.99,1.016,.045,dark,y);
    const pin=cylinder(this.piston,.12,1.75,dark,0,0,0);pin.rotation.x=Math.PI/2;
    g.add(this.crank);
    for(const z of [-.47,.47]){const m=cylinder(this.crank,.94,.20,dark,0,0,z);m.rotation.x=Math.PI/2;}
    const shaft=cylinder(this.crank,.25,2.25,bright);shaft.rotation.x=Math.PI/2;
    const crankpin=cylinder(this.crank,.19,1.02,copper,0,.78,0);crankpin.rotation.x=Math.PI/2;
    const counter=mesh(this.crank,new THREE.BoxGeometry(.91,.46,.26),shell,0,-.52,.56);counter.rotation.z=.12;
    this.rod=cylinder(g,.15,1,copper);
    for(const z of [-.65,.8]) {const m=cylinder(g,.36,.14,shell,0,0,z);m.rotation.x=Math.PI/2;}
    mesh(g,new THREE.BoxGeometry(2.9,.14,1.8),dark,0,-1.13,0);
    // A translucent chamber shows the changing volume; coloured moving particles show gas flow.
    const gas=material(0x69c7ff,.02,.48);gas.transparent=true;gas.opacity=.27;gas.depthWrite=false;
    this.chamber=new THREE.Mesh(new THREE.CylinderGeometry(.94,.94,1,48),gas);g.add(this.chamber);
    for(let i=0;i<15;i++) this.particles.push(sphere(g,.055+(i%3)*.012,this.flowMaterial));
    label(g,"INTAKE","#75c9ff",-1.91,4.55,.3);label(g,"EXHAUST","#ff8b75",1.91,4.55,.3);
    label(g,"PISTON","#ffe3b0",1.66,2.08,.46);
    label(g,"CRANK","#ffe3b0",1.43,-.47,.48);
  }
  update(degrees:number) {
    const s=engineState(degrees);
    this.crank.rotation.z=-degrees*Math.PI/180;
    this.piston.position.y=s.piston;
    link(this.rod,V(s.x,s.y,0),V(0,s.piston,0));
    this.intake.position.y=3.48-s.intake;this.exhaust.position.y=3.48-s.exhaust;
    const bottom=s.piston+.39, top=3.47, h=Math.max(.08,top-bottom);
    this.chamber.scale.y=h;this.chamber.position.y=bottom+h/2;
    const color=s.phase==="power"?0xff9b34:s.phase==="exhaust"?0xe2734a:0x6dbbff;
    this.chamber.material.color.setHex(color);this.chamber.material.emissive.setHex(s.ignition?0x965007:0x000000);
    this.chamber.material.opacity=s.phase==="power"?.46:.25;
    this.spark.visible=s.ignition;this.spark.scale.setScalar(1+Math.sin(s.t*50)*.32);
    this.flowMaterial.color.setHex(color);this.flowMaterial.emissive.setHex(s.phase==="power"?0x562200:0x091b24);
    this.particles.forEach((p,i)=>{
      const t=(s.t*2+i/15)%1;
      if(s.phase==="intake"||s.phase==="exhaust"){
        const f=s.phase==="intake"?t:1-t,sign=s.phase==="intake"?-1:1;
        p.position.set(sign*(2.1-(f*1.56)),3.98,.12+Math.sin(i*2.4)*.09);
        if(f>.64){const z=(f-.64)/.36;p.position.x=sign*.54*(1-z);p.position.y=3.98-z*(3.98-bottom-.1);}
      } else {const a=i*2.4,r=.23+(i%5)*.14;p.position.set(Math.cos(a)*r,bottom+.04+t*Math.max(.03,h-.08),Math.sin(a)*r);}
      p.visible=true;
    });
    return s;
  }
}

class PendulumModel {
  readonly group=new THREE.Group();
  private bob:THREE.Mesh;
  private string:THREE.Mesh;
  constructor(){
    const g=this.group,metal=steel(),base=material(0x526170,.32,.45);
    mesh(g,new THREE.BoxGeometry(4.4,.22,1.3),base,0,-3.25,0);
    for(const x of [-1.7,1.7])mesh(g,new THREE.BoxGeometry(.12,3.55,.12),metal,x,-1.42,-.24);
    mesh(g,new THREE.BoxGeometry(3.6,.15,.18),metal,0,.36,-.24);
    sphere(g,.12,material(0xffc857),0,.25,0);
    this.string=cylinder(g,.025,1,metal);
    this.bob=sphere(g,.25,material(0xff9a2e,.38,.25));
  }
  update(length:number,angle:number){const pivot=V(0,.25,0),b=V(length*Math.sin(angle),.25-length*Math.cos(angle),0);link(this.string,pivot,b);this.bob.position.copy(b);}
}

export class Simulation3D {
  readonly el=el("div","simulation3d");
  private renderer:THREE.WebGLRenderer;
  private scene=new THREE.Scene();
  private camera=new THREE.PerspectiveCamera(34,1,.05,100);
  private controls:OrbitControls;
  private view=el("div","sim-view");
  private side=el("div","sim-side");
  private title=el("div","sim-phase");
  private action=el("div","sim-action");
  private detail=el("div","sim-detail");
  private valves=el("div","sim-valves");
  private footer=el("div","sim-footer");
  private playButton=el("button","sim-play","Pause");
  private slider=el("input","sim-scrub");
  private value=el("output","sim-value");
  private phaseButtons:HTMLButtonElement[]=[];
  private ranges:{input:HTMLInputElement;out:HTMLOutputElement}[]=[];
  private engine?:EngineModel;
  private pendulum?:PendulumModel;
  private degrees=0;
  private length=1.5;
  private gravity=9.8;
  private t=0;
  private phaseEnd=720;
  private playing=true;
  private loopCycle=true;
  private raf=0;
  private last=performance.now();
  constructor(cmd:SimulationCmd) {
    this.el.dataset.preset=cmd.preset;
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
    this.renderer.setPixelRatio(Math.min(1.5,window.devicePixelRatio||1));
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.toneMapping=THREE.ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.35;
    this.view.append(this.renderer.domElement,el("div","sim-orbit","Drag to rotate · Scroll to zoom"));
    this.side.append(this.title,this.action,this.valves,this.detail);
    this.el.append(this.view,this.side,this.footer);
    this.scene.add(new THREE.HemisphereLight(0xe1eeff,0x514235,2.1));
    for(const [x,y,z,color,intensity] of [[5,8,7,0xffffff,3],[-5,2,5,0xaecaff,1.7],[2,6,-5,0xffab66,2]]){
      const light=new THREE.DirectionalLight(color,intensity);light.position.set(x,y,z);this.scene.add(light);
    }
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);
    this.controls.enableDamping=true;this.controls.enablePan=false;this.controls.minDistance=3;this.controls.maxDistance=25;
    if(cmd.preset==="engine"){
      this.engine=new EngineModel();this.scene.add(this.engine.group);
      this.camera.position.set(4.0,3.65,12.8);this.controls.target.set(0,1.65,0);
      const buttons=el("div","sim-strokes");
      for(const phase of ENGINE_PHASES){const b=el("button","",PHASE_TEXT[phase].name);b.type="button";b.onclick=()=>this.seek(phaseStart(phase)+85);this.phaseButtons.push(b);buttons.append(b);}
      this.side.append(buttons);
      this.slider.type="range";this.slider.min="0";this.slider.max="720";this.slider.step="1";this.slider.setAttribute("aria-label","Crank angle");this.slider.oninput=()=>this.seek(Number(this.slider.value));
      this.footer.append(this.playButton,this.slider,this.value);
      this.setCommand(cmd);
    }else{
      this.pendulum=new PendulumModel();this.scene.add(this.pendulum.group);this.camera.position.set(3.0,.2,8.8);this.controls.target.set(0,-1.35,0);
      this.length=cmd.length;this.gravity=cmd.gravity;
      this.title.textContent="Simple pendulum";this.action.textContent="Change the length or gravity.";
      this.detail.textContent="Small-angle model: longer pendulums swing more slowly.";
      this.side.append(this.range("Length (m)",.5,3,.1,this.length,v=>{this.length=v;this.refreshPendulum();}),this.range("Gravity (m/s²)",1.6,20,.1,this.gravity,v=>{this.gravity=v;this.refreshPendulum();}));
      this.footer.append(this.playButton,this.value);this.refreshPendulum();
    }
    this.playButton.type="button";this.playButton.onclick=()=>{if(!this.playing&&this.engine){this.loopCycle=true;this.phaseEnd=720;}this.playing=!this.playing;this.playButton.textContent=this.playing?"Pause":this.engine?"Play cycle":"Play";};
    this.controls.update();
    const frame=(now:number)=>{
      const dt=Math.min(.05,(now-this.last)/1000);this.last=now;
      if(this.playing){
        if(this.engine){this.degrees+=dt*90;if(this.degrees>=this.phaseEnd){if(this.loopCycle)this.degrees%=720;else{this.degrees=this.phaseEnd-.001;this.playing=false;this.playButton.textContent="Play cycle";}}}
        else this.t+=dt;
      }
      if(this.engine)this.refreshEngine();
      else this.pendulum?.update(this.length,.26*Math.cos(2*Math.PI*this.t/pendulumPeriod(this.length,this.gravity)));
      this.controls.update();this.renderer.render(this.scene,this.camera);this.raf=requestAnimationFrame(frame);
    };
    this.raf=requestAnimationFrame(frame);
  }
  private range(name:string,min:number,max:number,step:number,value:number,onChange:(v:number)=>void) {
    const label=el("label","sim-param",name),input=el("input"),out=el("output","",value.toFixed(1));
    input.type="range";input.min=String(min);input.max=String(max);input.step=String(step);input.value=String(value);
    input.oninput=()=>{out.textContent=Number(input.value).toFixed(1);onChange(Number(input.value));};label.append(out,input);this.ranges.push({input,out});return label;
  }
  private refreshPendulum(){this.valves.textContent="Period = "+pendulumPeriod(this.length,this.gravity).toFixed(2)+" s";this.value.textContent="15° amplitude · idealized";}
  private seek(degrees:number){this.degrees=Math.max(0,Math.min(719.999,degrees));this.playing=false;this.playButton.textContent="Play cycle";this.refreshEngine();}
  private refreshEngine(){
    const s=this.engine!.update(this.degrees),p=PHASE_TEXT[s.phase];
    this.el.dataset.phase=s.phase;this.title.textContent=p.name;this.title.style.color=p.color;this.action.textContent=p.action;this.valves.textContent=p.valves;this.detail.textContent=p.detail;
    this.slider.value=String(Math.floor(this.degrees));this.value.textContent=Math.floor(this.degrees)+"° / 720°";
    this.phaseButtons.forEach((b,i)=>b.setAttribute("aria-pressed",String(i===s.phaseIndex)));
  }
  setCommand(cmd:SimulationCmd){
    if(cmd.preset==="engine"){
      this.loopCycle=cmd.phase==="cycle";this.degrees=cmd.phase==="cycle"?0:phaseStart(cmd.phase);
      this.phaseEnd=this.loopCycle?720:this.degrees+180;this.playing=true;this.playButton.textContent="Pause";this.refreshEngine();
    }else if(this.pendulum){this.length=cmd.length;this.gravity=cmd.gravity;[this.length,this.gravity].forEach((v,i)=>{const r=this.ranges[i];if(r){r.input.value=String(v);r.out.textContent=v.toFixed(1);}});this.refreshPendulum();}
  }
  place(x:number,y:number,w:number,h:number){
    Object.assign(this.el.style,{left:x+"px",top:y+"px",width:w+"px",height:h+"px"});
    const ww=Math.max(1,this.view.clientWidth),hh=Math.max(1,this.view.clientHeight);
    this.renderer.setSize(ww,hh,false);this.camera.aspect=ww/hh;this.camera.updateProjectionMatrix();
  }
  dispose(){cancelAnimationFrame(this.raf);this.controls.dispose();
    this.scene.traverse(obj=>{const m=obj as THREE.Mesh;m.geometry?.dispose();for(const mat of Array.isArray(m.material)?m.material:m.material?[m.material]:[]){(mat as THREE.MeshStandardMaterial).map?.dispose();mat.dispose();}});
    this.renderer.dispose();this.renderer.forceContextLoss();this.el.remove();
  }
}
