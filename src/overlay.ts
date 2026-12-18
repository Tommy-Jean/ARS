// Only native validated normalized outline marks arrive here. No input capture or OS control.
import { listen } from "@tauri-apps/api/event";
import type { ScreenMark } from "./protocol";
const canvas = document.querySelector("canvas")!;
const ctx = canvas.getContext("2d")!;
const palette = {orange:"#ff862e",amber:"#ffd068",red:"#ff5d4f",blue:"#69c7ff",green:"#82ef87",white:"#fff",dim:"#d2b7a2"};
let marks: ScreenMark[] = [];
let timer = 0;
function render() {
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(innerWidth*dpr)); canvas.height = Math.max(1, Math.round(innerHeight*dpr));
  ctx.setTransform(dpr,0,0,dpr,0,0);
  const x = (n:number) => n/1000*innerWidth, y = (n:number) => n/1000*innerHeight;
  for (const mark of marks) {
    const [a,b,c,d] = mark.p;
    ctx.beginPath();
    if (mark.shape === "circle") ctx.ellipse(x(a+c/2),y(b+d/2),x(c/2),y(d/2),0,0,Math.PI*2);
    else {
      const angle = Math.atan2(y(d-b),x(c-a)), h = 22;
      ctx.moveTo(x(a),y(b)); ctx.lineTo(x(c),y(d));
      ctx.moveTo(x(c)-h*Math.cos(angle-.5),y(d)-h*Math.sin(angle-.5));
      ctx.lineTo(x(c),y(d));
      ctx.lineTo(x(c)-h*Math.cos(angle+.5),y(d)-h*Math.sin(angle+.5));
    }
    ctx.lineCap="round"; ctx.lineJoin="round";
    ctx.strokeStyle="#22140d"; ctx.lineWidth=9; ctx.stroke();
    ctx.strokeStyle=palette[mark.c] ?? palette.orange; ctx.lineWidth=5; ctx.stroke();
  }
}
void listen<ScreenMark[]>("screen:marks", ({payload}) => {
  clearTimeout(timer); marks=payload.slice(0,6); render();
  timer=window.setTimeout(()=>{marks=[];render();},12000);
});
addEventListener("resize",render);
