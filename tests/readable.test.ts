import { describe, expect, it } from "vitest";
import { wantsDepth } from "../src/intents";
import { layoutGraph } from "../src/layout";
import { READABLE_PX, readableSize, uiScale, wrapLabel } from "../src/readable";

describe("readable text on every screen", () => {
  it("4K at 200% and 1080p are the same desktop; 4K at 100% doubles everything", () => {
    expect(uiScale(1920, 1080)).toBe(1);
    expect(uiScale(3840, 2160)).toBe(2);
    expect(uiScale(1366, 768)).toBe(1);
    expect(uiScale(1080, 1920)).toBe(1);
  });
  it("grows small text up to the readable size, within its room, never shrinks it", () => {
    expect(readableSize(18, 0.7, 1) * 0.7).toBeCloseTo(READABLE_PX);
    expect(readableSize(40, 0.7, 1)).toBe(40);
    expect(readableSize(18, 0.7, 1, 100, 105)).toBeCloseTo(18.9);
    expect(readableSize(18, 0.7, 1, 100, 50)).toBe(18);
    expect(readableSize(16, 0.2, 1)).toBe(24); // at most 1.5x
  });
  it("wraps labels at spaces", () => expect(wrapLabel("Electric and magnetic fields", 13)).toEqual(["Electric and", "magnetic", "fields"]));

  it("draws Tommy's particle accelerator diagram with readable text (it was 6 px)", () => {
    const L = layoutGraph({ area: [40, 150, 920, 300], dir: "LR", nodes: [
      { id: "src", t: "Particle source", icon: "atom", c: "orange" }, { id: "acc", t: "Electric and magnetic fields", icon: "zap", c: "blue" },
      { id: "beam", t: "Fast beam", icon: "rocket", c: "green" }, { id: "tgt", t: "Collision or target", icon: "flask-conical", c: "red" }],
      edges: [{ from: "src", to: "acc", t: "pushed" }, { from: "acc", to: "beam", t: "speeds up" }, { from: "beam", to: "tgt", t: "hits" }] });
    expect(L.nodes[0].font).toBeGreaterThan(20);
    expect(L.nodes[0].x).toBeLessThan(L.nodes[3].x);
  });
});

describe("asking for more depth goes to the stronger model", () => {
  it.each(["Can you make a more detailed 3D model", "Can you put more detail in the 3D model?", "Can you correct it, the 3D model?", "go deeper", "Can you think deeper for the 3D model?", "explain that in depth", "that's wrong"])("%s", (q) => expect(wantsDepth(q)).toBe(true));
  it.each(["3D model", "how does a jet engine work", "how do I fix it", "is that correct", "talk with less detail", "Can you zoom in on the planet gear?"])("not: %s", (q) => expect(wantsDepth(q)).toBe(false));
});
