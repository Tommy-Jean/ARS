import { describe, expect, it } from "vitest";
import { BoxRouter } from "../src/boxes";

describe("BoxRouter", () => {
  it("starts in box 1, zooms into new boxes, and comes back", () => {
    const r = new BoxRouter();
    expect(r.start("DNS")).toEqual({ box: 1, reset: "DNS" });
    expect(r.zoom("Caching")).toEqual({ box: 2, reset: "Caching" });
    expect(r.current).toBe(2);
    expect(r.zoom("TTL")).toEqual({ box: 3, reset: "TTL" });
    expect(r.back()).toEqual({ box: 2 });
    expect(r.back()).toEqual({ box: 1 });
    expect(r.back()).toEqual({ box: 1 }); // can't go above the main box
  });

  it("reuses the deepest box when all three are open", () => {
    const r = new BoxRouter();
    r.start("A");
    r.zoom("B");
    r.zoom("C");
    expect(r.zoom("D")).toEqual({ box: 3, reset: "D" });
    expect(r.back()).toEqual({ box: 2 });
  });

  it("a page clears the current box", () => {
    const r = new BoxRouter();
    r.start("A");
    r.zoom("B");
    expect(r.page("B2")).toEqual({ box: 2, reset: "B2" });
  });

  it("go deeper continues in a new box from wherever it is", () => {
    const r = new BoxRouter();
    r.start("A");
    expect(r.zoom("Deeper")).toEqual({ box: 2, reset: "Deeper" });
  });
});
