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

describe("BoxRouter keeps what's on screen", () => {
  it("knows what each box shows and keeps it for follow-ups", () => {
    const r = new BoxRouter();
    expect(r.onScreen()).toEqual([]);
    r.start("…");
    r.setTitle("How DNS works");
    r.zoom("Caching");
    expect(r.onScreen()).toEqual(["How DNS works", "Caching"]);
    expect(r.keep()).toEqual({ box: 2 }); // nothing wiped
    r.back();
    expect(r.keep()).toEqual({ box: 1 });
  });

  it("forgets closed boxes", () => {
    const r = new BoxRouter();
    r.start("A");
    r.zoom("B");
    r.closed(2);
    expect(r.onScreen()).toEqual(["A"]);
    expect(r.current).toBe(1);
    r.closed(1);
    expect(r.onScreen()).toEqual([]);
    expect(r.keep()).toEqual({ box: 1 }); // a follow-up reopens box 1
  });

  it("a new topic wipes everything", () => {
    const r = new BoxRouter();
    r.start("A");
    r.zoom("B");
    expect(r.start("C")).toEqual({ box: 1, reset: "C" });
    expect(r.onScreen()).toEqual(["C"]);
  });
});

it("focuses existing boards without erasing and preserves sparse slot IDs", () => {
  const r = new BoxRouter(); r.start("Overview"); r.zoom("Detail"); r.zoom("Other");
  expect(r.focus(1)).toEqual({box:1});
  expect(r.zoom("other")).toEqual({box:3});
  r.closed(2);
  expect(r.slots()).toEqual([{box:1,title:"Overview",active:false},{box:3,title:"Other",active:true}]);
  expect(r.focus(2)).toBeNull();
  expect(r.zoom("New")).toEqual({box:2,reset:"New"});
});
