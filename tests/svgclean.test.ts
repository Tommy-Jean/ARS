// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { cleanSvg } from "../src/svgclean";

describe("cleanSvg (illustrations from the model)", () => {
  it("keeps drawing elements, shapes, gradients and transforms", () => {
    const out = cleanSvg(
      '<svg viewBox="0 0 100 100"><defs><radialGradient id="g"><stop offset="0" stop-color="#fff"/></radialGradient></defs>' +
        '<g transform="translate(10 10)"><circle cx="40" cy="40" r="30" fill="url(#g)" stroke="#5a2d0c" stroke-width="2"/>' +
        '<path d="M10 10 L20 20" fill="none"/></g></svg>',
    );
    expect(out).not.toBeNull();
    expect(out).toContain("<circle");
    expect(out).toContain('fill="url(#g)"');
    expect(out).toContain("radialGradient");
    expect(out).toContain('transform="translate(10 10)"');
  });

  it("removes scripts, event handlers, links, foreign content and external references", () => {
    const out = cleanSvg(
      '<svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script>' +
        '<a href="https://evil.test"><circle cx="5" cy="5" r="4" onclick="x()"/></a>' +
        '<foreignObject><div>hi</div></foreignObject>' +
        '<image href="https://evil.test/x.png"/><use href="#c"/>' +
        '<rect width="5" height="5" style="fill:url(https://evil.test/a)" fill="url(https://evil.test/b)"/></svg>',
    )!;
    for (const bad of ["script", "onload", "onclick", "evil.test", "foreignObject", "<image", "<use", "<a", "style="]) {
      expect(out, bad).not.toContain(bad);
    }
    expect(out).toContain("<circle"); // the circle inside the link survives
  });

  it("rejects things that aren't an SVG", () => {
    expect(cleanSvg("<html><body>x</body></html>")).toBeNull();
    expect(cleanSvg("not markup")).toBeNull();
  });
});
