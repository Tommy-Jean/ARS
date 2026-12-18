import { describe, expect, it } from "vitest";
import { parseLine } from "../src/protocol";

describe("3D, illustrations and keeping the boards", () => {
  it("parses a 3D scene and cleans every object", () => {
    const c = parseLine(
      'DRAW {"k":"scene3d","area":[50,50,600,450],"spin":true,"camera":[0,3,8],"objects":[' +
        '{"type":"sphere","p":[0,0,0],"r":1.2,"c":"amber"},' +
        '{"type":"bond","from":[0,0,0],"to":[2,0,0],"r":0.15},' +
        '{"type":"helix","p":[0,-2,0],"r":1,"h":4,"turns":3,"c":"blue"},' +
        '{"type":"surface","f":"sin(x)*cos(y)","x":[-3,3],"y":[-3,3]},' +
        '{"type":"label","p":[0,1.6,0],"t":"Nucleus"},' +
        '{"type":"warpdrive","p":[0,0,0]},' +
        '{"type":"box","p":[999,0,0],"size":[1,1,1]}]}',
    );
    expect(c && c.k).toBe("scene3d");
    if (!c || c.k !== "scene3d") return;
    expect(c.area).toEqual([50, 50, 600, 450]);
    expect(c.spin).toBe(true);
    expect(c.objects.map((o) => o.type)).toEqual(["sphere", "bond", "helix", "surface", "label", "box"]); // unknown type dropped
    expect(c.objects[0]).toMatchObject({ type: "sphere", p: [0, 0, 0], r: 1.2, c: "amber" });
    expect(c.objects[5]).toMatchObject({ p: [50, 0, 0] }); // clamped into the scene
  });

  it("caps 3D scenes at 60 objects and needs at least one", () => {
    const objects = Array.from({ length: 90 }, (_, i) => ({ type: "sphere", p: [i, 0, 0], r: 0.2 }));
    const c = parseLine(`DRAW ${JSON.stringify({ k: "scene3d", area: [0, 0, 500, 400], objects })}`);
    expect(c && c.k === "scene3d" && c.objects.length).toBe(60);
    expect(parseLine('DRAW {"k":"scene3d","area":[0,0,500,400],"objects":[]}')).toBeNull();
  });

  it("parses an illustration", () => {
    const svg = '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#c8843c"/></svg>';
    expect(parseLine(`DRAW ${JSON.stringify({ k: "svg", area: [100, 100, 300, 300], svg })}`)).toEqual({ k: "svg", area: [100, 100, 300, 300], svg });
    expect(parseLine(`DRAW ${JSON.stringify({ k: "svg", area: [100, 100, 300, 300], svg: "not svg" })}`)).toBeNull();
  });

  it("KEEP means: keep the boards, this is a follow-up", () => {
    expect(parseLine("KEEP")).toEqual({ k: "keep" });
    expect(parseLine("KEEP adding detail")).toEqual({ k: "keep" });
  });
});

it("supports an explicit replacement only on a valid 3D scene", () => {
  const c = parseLine('DRAW {"k":"scene3d","replace":true,"area":[30,30,940,540],"objects":[{"type":"ellipsoid","size":[8,3,3]}]}');
  expect(c).toMatchObject({k:"scene3d",replace:true});
  expect(parseLine('DRAW {"k":"scene3d","replace":true,"area":[30,30,940,540],"objects":[]}')).toBeNull();
});
