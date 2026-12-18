import { describe, expect, it } from "vitest";
import { parseLine } from "../src/protocol";

describe("rich drawing commands", () => {
  it("parses a graph and cleans it", () => {
    const c = parseLine(
      'DRAW {"k":"graph","area":[40,60,900,420],"dir":"LR","nodes":[{"id":"a","t":"Browser","icon":"monitor"},{"id":"b","t":"Server","c":"blue"}],"edges":[["a","b","HTTPS"],["b","zz"]]}',
    );
    expect(c).toEqual({
      k: "graph", area: [40, 60, 900, 420], dir: "LR",
      nodes: [{ id: "a", t: "Browser", icon: "monitor", c: "orange" }, { id: "b", t: "Server", c: "blue" }],
      edges: [{ from: "a", to: "b", t: "HTTPS" }], // edge to unknown node dropped
    });
  });

  it("caps graph size", () => {
    const nodes = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, t: `N${i}` }));
    const c = parseLine(`DRAW ${JSON.stringify({ k: "graph", area: [0, 0, 1000, 600], nodes, edges: [] })}`);
    expect(c && c.k === "graph" && c.nodes.length).toBe(14);
  });

  it("parses icons, math, plots and bar charts", () => {
    expect(parseLine('DRAW {"k":"icon","n":"database","p":[500,300],"s":80,"t":"Users DB"}')).toEqual({
      k: "icon", n: "database", p: [500, 300], s: 80, c: "orange", t: "Users DB",
    });
    expect(parseLine('DRAW {"k":"math","tex":"E = mc^2","p":[100,100],"s":40}')).toEqual({
      k: "math", tex: "E = mc^2", p: [100, 100], s: 40, c: "white",
    });
    expect(parseLine('DRAW {"k":"plot","area":[50,50,500,300],"x":[-6,6],"y":[-2,2],"fns":[{"f":"sin(x)","t":"sin"}],"xl":"t"}')).toEqual({
      k: "plot", area: [50, 50, 500, 300], x: [-6, 6], y: [-2, 2], fns: [{ f: "sin(x)", c: "blue", t: "sin" }], xl: "t", yl: "",
    });
    expect(parseLine('DRAW {"k":"bars","area":[50,50,500,300],"data":[["Mon",25],["Tue","x"],["Wed",57]],"unit":"min"}')).toEqual({
      k: "bars", area: [50, 50, 500, 300], data: [["Mon", 25], ["Wed", 57]], c: "orange", unit: "min",
    });
  });

  it("rejects broken rich commands", () => {
    for (const l of [
      'DRAW {"k":"icon","n":"Bad Name!","p":[1,2]}',
      'DRAW {"k":"math","tex":"","p":[1,2]}',
      'DRAW {"k":"plot","area":[0,0,10,10],"x":[5,5],"y":[0,1],"fns":[{"f":"x"}]}',
      'DRAW {"k":"plot","area":[0,0,10,10],"x":[0,1],"y":[0,1],"fns":[]}',
      'DRAW {"k":"graph","area":[0,0,10,10],"nodes":[]}',
      'DRAW {"k":"bars","area":[0,0,10,10],"data":[]}',
    ]) {
      expect(parseLine(l), l).toBeNull();
    }
  });

  it("parses scene and memory lines", () => {
    expect(parseLine("ZOOM How the cache works")).toEqual({ k: "zoom", t: "How the cache works" });
    expect(parseLine("BACK")).toEqual({ k: "back" });
    expect(parseLine("NOTE The user is a nursing student")).toEqual({ k: "note", t: "The user is a nursing student" });
    expect(parseLine("NOTE")).toBeNull();
  });
});
