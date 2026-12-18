import { describe,expect,it } from "vitest";
import { parseLine } from "../src/protocol";
import { motionPose,parseMotion } from "../src/motion3d";
import { loftGeometry } from "../src/scene3d";
const scene=(objects:unknown[],groups:unknown[]=[])=>parseLine("DRAW "+JSON.stringify({k:"scene3d",area:[0,0,900,540],objects,groups}));
const sections=[{y:.5,pts:[[-.4,0],[0,-.2],[.4,0],[0,.2]]},{y:1.8,pts:[[-.3,.1],[0,-.1],[.3,.1],[0,.3]]}];
describe("generic animated scenes",()=>{
  it("validates custom geometry, radial repeats, materials, and named groups",()=>{
    const cmd=scene([{type:"loft",sections,group:"rotor",repeat:{axis:"x",count:12},hex:"#ccbbaa"},{type:"flow",pts:[[-2,1,0],[2,1,0]],count:12,period:2}], [{id:"rotor",motion:{type:"rotate",axis:"x",period:4}}]);
    expect(cmd?.k).toBe("scene3d");
    if(cmd?.k!=="scene3d")throw Error("invalid");
    expect(cmd.objects[0]).toMatchObject({type:"loft",sections,hex:"#ccbbaa",repeat:{axis:"x",count:12,center:[0,0,0]},group:"rotor"});
    expect(cmd.groups?.[0].motion).toEqual({type:"rotate",axis:"x",period:4,direction:1});
    const g=loftGeometry(sections as Parameters<typeof loftGeometry>[0]);
    expect(g.attributes.position.count).toBe(16);
    expect(g.index!.count).toBe(36);
    expect(Array.from(g.attributes.normal.array).every(Number.isFinite)).toBe(true);g.dispose();
  });
  it("rotates groups and interpolates offsets deterministically",()=>{
    const r=parseMotion({type:"rotate",axis:"x",period:4})!;
    expect(motionPose(r,1).rot).toEqual([90,0,0]);
    expect(motionPose(r,4).rot).toEqual([0,0,0]);
    const k=parseMotion({type:"keyframes",period:4,mode:"pingpong",frames:[{t:0},{t:1,p:[0,2,0],rot:[0,0,30]}]})!;
    expect(motionPose(k,1)).toEqual({p:[0,1,0],rot:[0,0,15]});
    expect(motionPose(k,2)).toEqual({p:[0,2,0],rot:[0,0,30]});
    expect(motionPose(k,4)).toEqual({p:[0,0,0],rot:[0,0,0]});
  });
  it("supports generic ellipsoids with precise dimensions and transparent materials",()=>{
    expect(scene([{type:"ellipsoid",size:[8,3.5,3.5],finish:"glass",opacity:.2}])).toMatchObject({
      k:"scene3d",objects:[{type:"ellipsoid",size:[8,3.5,3.5],finish:"glass",opacity:.2}]
    });
    expect(scene([{type:"ellipsoid"}])).toBeNull();
  });
  it("rejects malformed geometry, unknown groups, nonnumeric and executable values",()=>{
    expect(scene([{type:"loft",sections:[sections[0],{y:.4,pts:sections[1].pts}]}])).toBeNull();
    expect(scene([{type:"box",group:"missing"}])).toBeNull();
    expect(scene([{type:"flow",pts:[[1,2,3],[1,2,3]]}])).toBeNull();
    expect(parseMotion({type:"keyframes",frames:[{t:0,p:"alert(1)"},{t:1}]})).toBeUndefined();
    expect(parseMotion({type:"keyframes",frames:[{t:0},{t:0}]})).toBeUndefined();
    const cmd=scene([{type:"sphere",hex:"url(https://example.com)",script:"alert(1)",r:.045}], [{id:"a",parent:"a"},{id:"b",motion:{type:"eval",code:"unsafe"}}]);
    expect(cmd).toMatchObject({k:"scene3d",groups:[{id:"b"}],objects:[{type:"sphere",r:.045}]});
    expect(JSON.stringify(cmd)).not.toMatch(/url\(|script|eval|unsafe/);
  });
  it("caps total expanded objects and defensively bounds animation parameters",()=>{
    const cmd=scene(Array.from({length:60},()=>({type:"loft",sections,repeat:{axis:"x",count:999}})));
    if(cmd?.k!=="scene3d")throw Error("invalid");
    expect(cmd.objects.length).toBe(6);
    expect(cmd.objects.every(o=>o.repeat?.count===24)).toBe(true);
    expect(parseMotion({type:"rotate",axis:"z",period:0})).toMatchObject({period:.25});
  });
});
