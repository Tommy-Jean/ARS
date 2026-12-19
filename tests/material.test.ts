import { describe, expect, it } from "vitest";
import { guessOutline, materialContext, pagesText, textPages } from "../src/material";
import { parseLine } from "../src/protocol";

describe("teaching from Tommy's own material", () => {
  it("finds chapters and their pages", () => {
    const pages = ["Title page", "Chapter 1 Limits\nSome text", "more", "Chapter 2 Derivatives\nslopes", "5.1 Chain Rule\nf(g(x))"];
    expect(guessOutline(pages)).toEqual([{ title: "Chapter 1 Limits", page: 2 }, { title: "Chapter 2 Derivatives", page: 4 }, { title: "5.1 Chain Rule", page: 5 }]);
  });
  it("sends only the outline with questions, pages on request", () => {
    const m = { name: "calc.pdf", pages: ["a", "b", "c"], outline: [{ title: "Chapter 1", page: 1 }] };
    const ctx = materialContext(m);
    expect(ctx).toContain('"calc.pdf", 3 pages');
    expect(ctx).not.toContain("--- page");
    expect(pagesText(m, 2, 3)).toBe("--- page 2 ---\nb\n--- page 3 ---\nc\n");
    expect(pagesText(m, 1, 99).match(/--- page/g)).toHaveLength(3);
  });
  it("cuts text files into pages at paragraph breaks", () => {
    const text = Array.from({ length: 10 }, (_, i) => `Paragraph ${i} ${"x".repeat(700)}`).join("\n\n");
    expect(textPages(text).length).toBeGreaterThan(1);
  });
  it("PAGES lines", () => {
    expect(parseLine("PAGES 12-18")).toEqual({ k: "pages", from: 12, to: 18 });
    expect(parseLine("PAGES 7")).toEqual({ k: "pages", from: 7, to: 7 });
    expect(parseLine("PAGES all")).toBeNull();
  });
});
