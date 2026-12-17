// Illustrations come from the model as SVG. Only drawing is kept: shapes, groups, gradients,
// geometry and paint attributes. No scripts, event handlers, links, images, external
// references, CSS or foreign content, so an illustration can only ever be a picture.

const ELEMENTS = new Set([
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon",
  "defs", "lineargradient", "radialgradient", "stop", "clippath",
]);
const ATTRS = new Set([
  "viewbox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy",
  "d", "points", "transform", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity",
  "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "opacity", "offset", "stop-color", "stop-opacity",
  "gradientunits", "gradienttransform", "spreadmethod", "id", "clip-path", "clippathunits", "preserveaspectratio",
]);
const SVG_NS = "http://www.w3.org/2000/svg";

/** Only local references like url(#grad) are allowed in paint and clip attributes. */
const safeValue = (name: string, v: string) =>
  !/url\(/i.test(v) || /^\s*url\(\s*#[\w-]+\s*\)\s*$/.test(v) ? !/javascript:|expression\(|@import/i.test(v) || name === "d" : false;

export function cleanSvg(src: string): string | null {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(src, "image/svg+xml");
  } catch {
    return null;
  }
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== "svg" || doc.getElementsByTagName("parsererror").length) return null;

  const outRoot = document.createElementNS(SVG_NS, "svg");
  const copy = (from: Element, to: Element) => {
    for (const a of Array.from(from.attributes)) {
      const name = a.name.toLowerCase();
      if (ATTRS.has(name) && safeValue(name, a.value)) to.setAttribute(a.name, a.value);
    }
    for (const child of Array.from(from.children)) {
      const tag = child.nodeName.toLowerCase();
      if (ELEMENTS.has(tag) && tag !== "svg") {
        const el = document.createElementNS(SVG_NS, child.nodeName);
        copy(child, el);
        to.appendChild(el);
      } else if (tag === "a") {
        copy(child, to); // keep what's inside a link, drop the link itself
      }
    }
  };
  copy(root, outRoot);
  outRoot.setAttribute("xmlns", SVG_NS);
  return new XMLSerializer().serializeToString(outRoot);
}
