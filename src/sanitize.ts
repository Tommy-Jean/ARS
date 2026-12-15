import type { Highlight, Lesson, Step } from "./types";

/**
 * Defence in depth for model-written SVG. The visual is also shown inside an
 * iframe with an empty sandbox (no scripts), so this is a second layer.
 */
export function cleanSvg(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const start = raw.indexOf("<svg");
  const end = raw.lastIndexOf("</svg>");
  if (start === -1 || end === -1) return undefined;
  let svg = raw.slice(start, end + 6);
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, "");
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "");
  svg = svg.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  svg = svg.replace(/(href|xlink:href)\s*=\s*("|')\s*(?!#)[^"']*\2/gi, "");
  return svg;
}

const clamp01 = (n: unknown): number => {
  const v = typeof n === "number" && Number.isFinite(n) ? n : 0;
  return Math.min(1, Math.max(0, v));
};

function cleanHighlights(raw: unknown): Highlight[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .filter((h) => h && typeof h === "object")
    .map((h: Record<string, unknown>) => {
      const x = clamp01(h.x);
      const y = clamp01(h.y);
      return {
        x,
        y,
        w: Math.min(clamp01(h.w), 1 - x),
        h: Math.min(clamp01(h.h), 1 - y),
        label: typeof h.label === "string" ? h.label.slice(0, 60) : undefined,
      };
    })
    .filter((h) => h.w > 0 && h.h > 0);
  return out.length ? out : undefined;
}

/** Turn the model's tool input into a Lesson we can safely play. */
export function parseLesson(input: unknown): Lesson {
  const obj = (input ?? {}) as Record<string, unknown>;
  const rawSteps = Array.isArray(obj.steps) ? obj.steps : [];
  const steps: Step[] = rawSteps
    .filter((s) => s && typeof s === "object" && typeof (s as Step).say === "string")
    .map((s: Record<string, unknown>) => ({
      say: String(s.say).trim(),
      svg: cleanSvg(s.svg),
      highlights: cleanHighlights(s.highlights),
    }))
    .filter((s) => s.say.length > 0);
  if (steps.length === 0) throw new Error("The model returned no usable steps.");
  return {
    title: typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : "Explanation",
    steps,
  };
}
