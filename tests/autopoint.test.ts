import { describe, expect, it } from "vitest";
import { findMentions, labelsOf } from "../src/autopoint";

describe("automatic pointing", () => {
  const plot = labelsOf({ k: "plot", id: "g", fns: [{ f: "x", t: "O(n)" }, { f: "x^2", t: "O(n^2)" }, { f: "log(x)", t: "O(log n)" }] });
  const graph = labelsOf({ k: "graph", id: "flow", nodes: [{ id: "i", t: "Intake" }, { id: "c", t: "Compressor" }, { id: "b", t: "Burn" }] });
  it("finds the curve a sentence names, even written differently", () => {
    expect(findMentions("The steep curve is O(n squared), which gets slow fast.", plot)).toEqual([{ target: "g/1", at: expect.any(Number) }]);
    const both = findMentions("The straight line is O(n), and the flattest is O(log n).", plot).map((m) => m.target);
    expect(both).toEqual(["g/0", "g/2"]);
  });
  it("circles diagram boxes in the order they're said, at the right moment", () => {
    const m = findMentions("Air comes in at the intake, the compressor squeezes it, then fuel burns.", graph);
    expect(m.map((x) => x.target)).toEqual(["flow/i", "flow/c", "flow/b"]);
    expect(m[0].at).toBeLessThan(m[1].at);
    expect(m[1].at).toBeLessThan(m[2].at);
  });
  it("says nothing when nothing drawn is mentioned", () => {
    expect(findMentions("Big O is about growth.", graph)).toEqual([]);
  });
  it("names 3D parts by their label", () => {
    const parts = labelsOf({ k: "scene3d", objects: [{ t: "Piston" }, { t: "Connecting rod" }] });
    expect(findMentions("The piston pushes the connecting rod down.", parts).map((m) => m.target)).toEqual(["Piston", "Connecting rod"]);
  });
});
