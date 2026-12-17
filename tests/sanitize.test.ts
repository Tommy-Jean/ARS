import { describe, expect, it } from "vitest";
import { cleanSvg, parseLesson } from "../src/sanitize";
import { buildRequest } from "../src/claude";

describe("cleanSvg", () => {
  it("strips scripts, handlers, foreignObject and external hrefs", () => {
    const out = cleanSvg(
      `x<svg viewBox="0 0 1 1" onload="evil()"><script>alert(1)</script><a href="https://evil.test"><rect onclick='x()' width="1"/></a><foreignObject><div/></foreignObject><use href="#ok"/></svg>y`,
    )!;
    expect(out).not.toMatch(/script|onload|onclick|foreignObject|evil/i);
    expect(out).toContain('href="#ok"');
    expect(out.startsWith("<svg")).toBe(true);
  });
  it("rejects non-svg", () => expect(cleanSvg("<div/>")).toBeUndefined());
});

describe("parseLesson", () => {
  it("clamps highlights and drops empty steps", () => {
    const l = parseLesson({
      title: "T",
      steps: [{ say: " hi ", highlights: [{ x: 0.9, y: -1, w: 0.5, h: 2 }] }, { say: "" }, { nope: 1 }],
    });
    expect(l.steps).toHaveLength(1);
    expect(l.steps[0].say).toBe("hi");
    const h = l.steps[0].highlights![0];
    expect(h.x + h.w).toBeLessThanOrEqual(1);
    expect(h.y + h.h).toBeLessThanOrEqual(1);
  });
  it("throws when nothing usable", () => expect(() => parseLesson({ steps: [] })).toThrow());
});

describe("buildRequest", () => {
  it("attaches the screenshot and offers the present tool without forcing it", () => {
    const r = buildRequest({
      question: "what is this?",
      mode: "teach",
      history: [],
      screenshot: { mediaType: "image/jpeg", data: "AAAA" },
      settings: { model: "", rate: 1 },
    });
    expect(r.tool_choice).toEqual({ type: "auto" });
    expect(r.tools.map((t) => t.name)).toEqual(["present"]);
    const last = r.messages[r.messages.length - 1].content as { type: string }[];
    expect(last.map((b) => b.type)).toEqual(["image", "text"]);
    expect(r.model).toBe("claude-sonnet-5-5");
  });
});
