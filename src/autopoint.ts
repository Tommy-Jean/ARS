// Automatic pointing (Tommy, 2026-12-19: "he is still not circling concepts he's mentioning").
// The model was supposed to put {id} markers in its sentences and didn't. Now ARS also looks at
// what each sentence says: when it names something that's drawn (a box of a diagram, a curve of a
// plot, a bar, a labelled icon or text, a part of a 3D model), it circles that thing as the voice
// gets to the word. Pure code, tested.

export interface Label {
  /** What's written on the drawing ("Compressor", "O(n^2)", "Fan"). */
  label: string;
  /** What to point at: a drawing id, "id/part", or a 3D part's name. */
  target: string;
}

const STOP = new Set(
  "the a an and or of to in on at is it its this that these those what why how so are was be with for by from as then than into your you i we they he she them our their up down out over under very just".split(" "),
);

/** Lowercase words with their character positions; "n^2" and "n²" read as "n squared". */
function words(text: string): { w: string; at: number }[] {
  const t = text.toLowerCase().replace(/\^\s*2|²/g, " squared").replace(/\^\s*3|³/g, " cubed");
  // Positions are approximate after the replacements above; they only time the circle.
  const out: { w: string; at: number }[] = [];
  for (const m of t.matchAll(/[\p{L}\p{N}]+/gu)) out.push({ w: m[0].replace(/(?<=\w{3})s$/, ""), at: m.index ?? 0 });
  return out;
}

function labelWords(label: string): string[] {
  return words(label).map((x) => x.w).filter((w) => !STOP.has(w));
}

/**
 * Where a sentence mentions drawn things: up to `max` targets, each with the moment as a fraction
 * of the sentence (0..1), in the order they're said. A label counts when all its words (at most
 * one missing for long labels) come close together in the sentence.
 */
export function findMentions(sentence: string, labels: Label[], max = 3): { target: string; at: number }[] {
  const ws = words(sentence);
  const len = Math.max(1, sentence.length);
  const hits: { target: string; at: number; start: number; end: number; strength: number }[] = [];
  for (const l of labels) {
    const lw = labelWords(l.label);
    if (!lw.length || lw.length > 6) continue;
    const need = lw.length >= 4 ? lw.length - 1 : lw.length;
    // The best place in the sentence: where most of the label's words come together.
    let best: { at: number; start: number; found: number } | null = null;
    for (let i = 0; i < ws.length; i++) {
      if (!lw.includes(ws[i].w)) continue;
      const span = ws.slice(i, i + lw.length + 2);
      const found = lw.filter((w) => span.some((s) => s.w === w)).length;
      if (found >= need && (!best || found > best.found)) best = { at: ws[i].at, start: i, found };
    }
    if (best) hits.push({ target: l.target, at: best.at / len, start: best.start, end: best.start + lw.length, strength: best.found });
  }
  // Overlapping mentions ("O(n squared)" also contains "O(n)"): keep the one that matched more words.
  hits.sort((a, b) => b.strength - a.strength || a.start - b.start);
  const kept: typeof hits = [];
  for (const h of hits) {
    if (kept.some((k) => k.target === h.target || (h.start < k.end && k.start < h.end))) continue;
    kept.push(h);
  }
  return kept.sort((a, b) => a.at - b.at).slice(0, max).map(({ target, at }) => ({ target, at: Math.min(1, at) }));
}

/** The labels of one drawing (its parts as "id/part"). */
export function labelsOf(cmd: { k: string; id?: string } & Record<string, unknown>): Label[] {
  const id = cmd.id;
  const out: Label[] = [];
  const add = (label: unknown, target: string | undefined) => { if (typeof label === "string" && label.trim() && target) out.push({ label, target }); };
  switch (cmd.k) {
    case "graph":
      for (const n of (cmd.nodes as { id: string; t: string }[]) ?? []) add(n.t, id && `${id}/${n.id}`);
      break;
    case "plot":
      ((cmd.fns as { t?: string }[]) ?? []).forEach((f, i) => add(f.t, id && `${id}/${i}`));
      break;
    case "bars":
      ((cmd.data as [string, number][]) ?? []).forEach(([l], i) => add(l, id && `${id}/${i}`));
      break;
    case "icon": case "text": case "box":
      add(cmd.t, id);
      break;
    case "scene3d":
      // 3D parts are found by their name in whichever window shows them.
      for (const o of (cmd.objects as { t?: string }[]) ?? []) add(o.t, o.t);
      break;
  }
  return out;
}
