import { describe, expect, it } from "vitest";
import { LineSplitter, parseLine } from "../src/protocol";

describe("LineSplitter", () => {
  it("returns only complete lines, across arbitrary chunk boundaries", () => {
    const s = new LineSplitter();
    expect(s.push("TITLE Ste")).toEqual([]);
    expect(s.push("am\nSAY Hi")).toEqual(["TITLE Steam"]);
    expect(s.push(" there\r\n\nDRAW {}")).toEqual(["SAY Hi there"]);
    expect(s.flush()).toEqual(["DRAW {}"]);
    expect(s.flush()).toEqual([]);
  });
});

describe("parseLine", () => {
  it("parses title and say lines (with or without a colon)", () => {
    expect(parseLine("TITLE Why the sky is blue")).toEqual({ k: "title", t: "Why the sky is blue" });
    expect(parseLine("SAY: Light scatters.")).toEqual({ k: "say", t: "Light scatters." });
    expect(parseLine("  say   Sunlight is white.  ")).toEqual({ k: "say", t: "Sunlight is white." });
  });

  it("parses draw commands and fills defaults", () => {
    expect(parseLine('DRAW {"k":"line","p":[10,20,300,40],"c":"amber"}')).toEqual({
      k: "line", p: [10, 20, 300, 40], c: "amber", w: 3,
    });
    expect(parseLine('DRAW {"k":"text","p":[50,80],"t":"Sun"}')).toEqual({
      k: "text", p: [50, 80], t: "Sun", c: "white", s: 24,
    });
    expect(parseLine('DRAW {"k":"rect","p":[0,0,100,50],"fill":true,"c":"blue","w":5}')).toEqual({
      k: "rect", p: [0, 0, 100, 50], c: "blue", w: 5, fill: true,
    });
    expect(parseLine('DRAW {"k":"path","d":[[0,0],[10,10],[20,0]]}')).toEqual({
      k: "path", d: [[0, 0], [10, 10], [20, 0]], c: "orange", w: 3,
    });
    expect(parseLine('DRAW {"k":"clear"}')).toEqual({ k: "clear" });
  });

  it("parses boxes, curves, dashes and page breaks", () => {
    expect(parseLine('DRAW {"k":"box","p":[10,20,200,80],"t":"Kernel","c":"amber","fill":true}')).toEqual({
      k: "box", p: [10, 20, 200, 80], t: "Kernel", c: "amber", w: 3, s: 22, fill: true,
    });
    expect(parseLine('DRAW {"k":"curve","p":[0,0,50,-40,100,0],"head":true,"dash":true}')).toEqual({
      k: "curve", p: [0, 0, 50, -40, 100, 0], c: "orange", w: 3, head: true, dash: true,
    });
    expect(parseLine('DRAW {"k":"line","p":[0,0,9,9],"dash":true}')).toMatchObject({ dash: true });
    expect(parseLine('PAGE How it is stored')).toEqual({ k: "page", t: "How it is stored" });
    expect(parseLine('DRAW {"k":"page","t":"Next"}')).toEqual({ k: "page", t: "Next" });
    expect(parseLine('DRAW {"k":"box","p":[1,2,3,4]}')).toEqual({ k: "box", p: [1, 2, 3, 4], t: "", c: "orange", w: 3, s: 22 });
  });

  it("clamps and cleans untrusted values", () => {
    const big = parseLine('DRAW {"k":"line","p":[-9999,5,99999,"x"],"c":"mint","w":400}');
    expect(big).toEqual({ k: "line", p: [-50, 5, 1050, 0], c: "orange", w: 12 });
    const t = parseLine(`DRAW {"k":"text","p":[1,2],"t":"${"x".repeat(300)}","s":999}`);
    expect(t && t.k === "text" && t.t.length).toBe(80);
    expect(t && t.k === "text" && t.s).toBe(64);
    const pts = Array.from({ length: 500 }, (_, i) => [i, i]);
    const p = parseLine(`DRAW {"k":"path","d":${JSON.stringify(pts)}}`);
    expect(p && p.k === "path" && p.d.length).toBe(300);
  });

  it("ignores anything it can't use", () => {
    for (const l of [
      "",
      "Sure! Here is the answer:",
      "```",
      "DRAW not json",
      'DRAW {"k":"explode"}',
      'DRAW {"k":"line","p":[1,2]}',
      'DRAW {"k":"path","d":[[1,2]]}',
      'DRAW {"k":"text","p":[1,2],"t":""}',
      "SAY    ",
    ]) {
      expect(parseLine(l)).toBeNull();
    }
  });
});
