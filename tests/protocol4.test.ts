import { describe, expect, it } from "vitest";
import { parseLine } from "../src/protocol";

// Drawings Haiku sent in Tommy's log (2026-12-19 17:25) that ARS threw away.
describe("drawing slips are drawn, not rejected", () => {
  it("a name after the JSON is the drawing's id", () => {
    const c = parseLine('DRAW {"k":"graph","area":[40,120,920,300],"dir":"LR","nodes":[{"id":"a","t":"Crankcase"},{"id":"b","t":"Transfer port"}],"edges":[["a","b","fresh mix"]]} #flow');
    expect(c).toMatchObject({ k: "graph", id: "flow", edges: [{ from: "a", to: "b", t: "fresh mix" }] });
  });
  it("an id inside the JSON wins over the one after it", () => {
    expect(parseLine('DRAW {"k":"arrow","p":[1,2,3,4],"id":"inner"} #outer')).toMatchObject({ id: "inner" });
  });
  it("a 3D flow on a flat board becomes a dashed arrow or curve", () => {
    expect(parseLine('DRAW {"k":"flow","pts":[[300,480],[300,380]],"id":"intake"}')).toMatchObject({ k: "arrow", p: [300, 480, 300, 380], dash: true, id: "intake" });
    expect(parseLine('DRAW {"k":"flow","pts":[[0,0],[50,40],[100,0]]}')).toMatchObject({ k: "curve", head: true, dash: true });
    expect(parseLine('DRAW {"k":"flow","pts":[[0,0]]}')).toBeNull();
  });
});

describe("marks on the screen", () => {
  it("a box on the screen becomes a circle around it, and keeps its id", () => {
    const c = parseLine('DRAW {"k":"screen","shape":"rect","p":[346,410,410,80],"c":"blue","id":"def"}');
    expect(c).toMatchObject({ k: "screen", shape: "circle", c: "blue", id: "def" });
    const [x, y, w, h] = (c as { p: number[] }).p;
    expect(x).toBeLessThanOrEqual(346); expect(y).toBeLessThanOrEqual(410);
    expect(x + w).toBeGreaterThanOrEqual(756); expect(y + h).toBeGreaterThanOrEqual(490);
    expect(x + w).toBeLessThanOrEqual(1000);
  });
  it("circles keep their id too", () => {
    expect(parseLine('DRAW {"k":"screen","shape":"circle","p":[10,10,100,100],"c":"green","id":"pic"}')).toMatchObject({ id: "pic" });
  });
});
