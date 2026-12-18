import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLine, PART_NAMES, webUrl, type Cmd, type DrawCmd } from "../src/protocol";
import { compactAnswer, describeDraw } from "../src/describe";
import { buildPart, partMaterials, partMotion } from "../src/parts3d";
import { BoxRouter } from "../src/boxes";
import { Memory } from "../src/memory";

const scene = (objects: unknown[]) => `DRAW ${JSON.stringify({ k: "scene3d", area: [20, 20, 960, 560], objects })}`;

describe("new commands", () => {
  it("MODEL opens window 2; OPEN takes only web addresses; LIST and READ take a path", () => {
    expect(parseLine("MODEL Jet engine")).toEqual({ k: "model", t: "Jet engine" });
    expect(parseLine("MODEL")).toEqual({ k: "model", t: "3D model" });
    expect(parseLine("OPEN https://en.wikipedia.org/wiki/Jet_engine")).toEqual({ k: "open", url: "https://en.wikipedia.org/wiki/Jet_engine" });
    expect(parseLine("OPEN youtube.com")).toEqual({ k: "open", url: "https://youtube.com/" });
    for (const bad of ["OPEN file:///C:/Windows", "OPEN javascript:alert(1)", "OPEN https://me:pw@evil.com", "OPEN localhost"]) expect(parseLine(bad)).toBeNull();
    expect(parseLine('LIST "C:\\Users\\Tommy\\Notes"')).toEqual({ k: "list", path: "C:\\Users\\Tommy\\Notes" });
    expect(parseLine("READ notes/todo.md")).toEqual({ k: "read", path: "notes/todo.md" });
    expect(parseLine("READ")).toBeNull();
    expect(webUrl("https://example.com/a b")).toBe("https://example.com/a%20b");
  });

  it("parts are checked: known names, clamped numbers, valid motions", () => {
    const c = parseLine(scene([
      { type: "part", name: "gear", n: 500, r: 1, move: "spin", period: 0.01, s: 99, t: "Drive gear" },
      { type: "part", name: "rocket-launcher" },
      { type: "part", name: "piston", move: "explode" },
      { type: "part", name: "pipe" },
      { type: "part", name: "pipe", pts: [[0, 0, 0], [1, 1, 0]] },
    ])) as Extract<Cmd, { k: "scene3d" }>;
    expect(c.objects.map((o) => o.name)).toEqual(["gear", "piston", "pipe"]);
    const g = c.objects[0];
    expect(g.n).toBe(48);
    expect(g.period).toBe(0.25);
    expect(g.s).toBe(20);
    expect(g.move).toBe("spin");
    expect(g.t).toBe("Drive gear");
    expect(c.objects[1].move).toBeUndefined();
  });
});

describe("parts library", () => {
  it("builds every part as real, finite geometry", () => {
    const mats = partMaterials(new THREE.MeshStandardMaterial());
    for (const name of PART_NAMES) {
      const o = { type: "part" as const, name, c: "amber" as const, ...(name === "pipe" ? { pts: [[0, 0, 0], [1, 1, 0], [2, 1, 1]] as [number, number, number][] } : {}) };
      const obj = buildPart(name, o, mats);
      let meshes = 0;
      obj.traverse((x) => {
        const m = x as THREE.Mesh;
        if (!m.isMesh) return;
        meshes++;
        const pos = m.geometry.getAttribute("position");
        expect(pos.count, name).toBeGreaterThan(2);
        for (let i = 0; i < pos.array.length; i++) expect(Number.isFinite(pos.array[i]), name).toBe(true);
      });
      expect(meshes, name).toBeGreaterThan(0);
      const box = new THREE.Box3().setFromObject(obj);
      expect(box.getSize(new THREE.Vector3()).length(), name).toBeGreaterThan(0.2);
      expect(box.getSize(new THREE.Vector3()).length(), name).toBeLessThan(20);
    }
  });

  it("spin, pump and swing become motions around the part's own axis", () => {
    expect(partMotion({ type: "part", c: "amber", move: "spin", period: 3 })).toEqual({ type: "rotate", axis: "y", period: 3, direction: 1 });
    expect(partMotion({ type: "part", c: "amber", move: "pump", amp: 1 })).toMatchObject({ type: "keyframes", mode: "pingpong" });
    expect(partMotion({ type: "part", c: "amber" })).toBeUndefined();
  });
});

describe("keeping the context of what was drawn", () => {
  it("describes drawings in a few words", () => {
    const g = parseLine('DRAW {"k":"graph","area":[40,120,920,260],"dir":"LR","nodes":[{"id":"i","t":"Intake"},{"id":"b","t":"Burn"}],"edges":[["i","b"]]}') as DrawCmd;
    expect(describeDraw(g)).toBe("diagram: Intake → Burn");
    const s = parseLine(scene([{ type: "part", name: "fan", t: "Fan" }, { type: "part", name: "turbine" }, { type: "sphere", r: 1 }])) as DrawCmd;
    expect(describeDraw(s)).toBe("3D model (3 objects; parts: fan, turbine): Fan, turbine");
  });

  it("older answers keep what was said and a DREW line per drawing", () => {
    const raw = ["TITLE Jet", "SAY Air goes in.", 'DRAW {"k":"text","p":[80,100],"t":"Air"}', "MODEL Jet engine", scene([{ type: "part", name: "fan", t: "Fan" }]), "SAY Look at the fan.", "DRAW {broken"].join("\n");
    expect(compactAnswer(raw)).toBe(["TITLE Jet", "SAY Air goes in.", 'DREW text "Air"', "MODEL Jet engine", "DREW 3D model (1 objects; parts: fan): Fan", "SAY Look at the fan."].join("\n"));
    const store = new Map<string, string>();
    const m = new Memory({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) });
    m.addExchange("how does a jet engine work", raw);
    m.addExchange("make the fan red", "KEEP\nSAY Done.");
    expect(m.history()[1].text).toContain("DREW 3D model");
    expect(m.history()[1].text).not.toContain('"objects"');
  });

  it("window 2 opens beside window 1 without moving the explanation off it", () => {
    const r = new BoxRouter();
    r.start("Jet engine");
    expect(r.side("Jet engine 3D")).toEqual({ box: 2, reset: "Jet engine 3D" });
    expect(r.current).toBe(1);
    expect(r.slots().map((s) => s.box)).toEqual([1, 2]);
    expect(r.focus(2)).toEqual({ box: 2 });
    expect(r.current).toBe(2);
  });
});
