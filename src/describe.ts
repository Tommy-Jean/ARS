// Short, plain descriptions of what was drawn, so ARS keeps the context of its own windows:
// older answers are remembered as "DREW 3D model: Fan, Turbine…" instead of kilobytes of
// coordinates, and each question says what's in window 1 and window 2 right now.
import { parseLine, type Cmd, type DrawCmd } from "./protocol";

const list = (xs: (string | undefined)[], n = 8) => {
  const v = xs.filter((x): x is string => !!x && !!x.trim());
  return v.length > n ? `${v.slice(0, n).join(", ")} +${v.length - n} more` : v.join(", ");
};

export function describeDraw(c: DrawCmd): string {
  const what = describeKind(c);
  return c.id ? `${what} #${c.id}` : what;
}

function describeKind(c: DrawCmd): string {
  switch (c.k) {
    case "graph": return `diagram: ${c.nodes.map((n) => n.t).join(c.dir === "LR" ? " → " : " / ")}`;
    case "scene3d": {
      const named = list(c.objects.map((o) => o.t ?? (o.type === "part" ? o.name : undefined)), 10);
      const parts = list([...new Set(c.objects.filter((o) => o.type === "part").map((o) => o.name))], 6);
      return `3D model (${c.objects.length} objects${parts ? `; parts: ${parts}` : ""})${named ? `: ${named}` : ""}`;
    }
    case "sim": return `${c.preset} simulation`;
    case "plot": return `plot of ${list(c.fns.map((f) => f.t || f.f))}`;
    case "bars": return `bar chart: ${list(c.data.map(([l]) => l))}`;
    case "math": return `formula ${c.tex}`;
    case "icon": return `icon ${c.n}${c.t ? ` "${c.t}"` : ""}`;
    case "text": return `text "${c.t}"`;
    case "box": return `box "${c.t}"`;
    case "svg": return "illustration";
    case "screen": return "mark on the user's screen";
    case "clear": return "cleared";
    case "erase": return `erased #${c.id}`;
    default: return c.k;
  }
}

/** The answer as it's remembered: what was said and the structure, drawings as DREW lines. */
export function compactAnswer(raw: string): string {
  const out: string[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    if (/^\s*DRAW\b/i.test(line)) {
      const c = parseLine(line) as Cmd | null;
      if (c && c.k !== "screen" && c.k !== "clear") out.push(`DREW ${describeDraw(c as DrawCmd)}`);
    } else if (/^\s*(TITLE|KEEP|SAY|PAGE|ZOOM|FOCUS|BACK|MODEL|OPEN|LIST|READ|DREW)\b/i.test(line)) out.push(line.trim());
  }
  return out.join("\n");
}
