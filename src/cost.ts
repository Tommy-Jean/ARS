// What the API costs per day, shown in Settings only (Tommy: keep it off the main view).
// Two buckets: "talk" (speech + window drawings together) and "model3d" (the 3D models).
// The API reports tokens per answer; the 3D share is the part of the answer that built 3D models.
import type { Answer } from "./session";

/** USD per million tokens (Claude API list prices, Dec 2026; Haiku 5.5 for prompts up to 100k tokens). */
export const PRICES: { match: RegExp; input: number; output: number; cacheRead: number; cacheWrite: number }[] = [
  { match: /^claude-haiku-5-5/, input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  { match: /^claude-sonnet-5-5/, input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  { match: /^claude-opus-5-5/, input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
];

export type Bucket = { usd: number; input: number; output: number; answers: number; unpriced: number };
export type Day = { talk: Bucket; model3d: Bucket };
type Saved = Record<string, Day>;

const KEY = "ars.cost.v1";
const KEEP_DAYS = 62;
const empty = (): Bucket => ({ usd: 0, input: 0, output: 0, answers: 0, unpriced: 0 });

export type Store = Pick<Storage, "getItem" | "setItem">;

export function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function load(store: Store): Saved {
  try {
    const v = JSON.parse(store.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Saved) : {};
  } catch {
    return {};
  }
}

/** Dollars for one answer, or null if the model has no known price (e.g. GPT IDs). */
export function priceOf(model: string, u: Answer["usage"]): number | null {
  const p = PRICES.find((x) => x.match.test(model));
  if (!p) return null;
  return (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1e6;
}

/** Add an answer's cost to today. The output that built 3D models goes to the 3D bucket. */
export function recordAnswer(store: Store, model: string, a: Pick<Answer, "usage" | "modelChars" | "raw">, now = new Date()): void {
  const all = load(store);
  const k = dayKey(now);
  const day = all[k] ?? { talk: empty(), model3d: empty() };
  const share = a.raw.length ? Math.min(1, a.modelChars / a.raw.length) : 0;
  const usd = priceOf(model, a.usage);
  // Input (the prompt) is shared; split it the same way as the output.
  const add = (b: Bucket, f: number) => {
    if (f <= 0) return;
    b.input += Math.round((a.usage.input + a.usage.cacheRead + a.usage.cacheWrite) * f);
    b.output += Math.round(a.usage.output * f);
    b.answers += 1;
    if (usd === null) b.unpriced += 1;
    else b.usd += usd * f;
  };
  add(day.talk, 1 - share);
  add(day.model3d, share);
  all[k] = day;
  for (const old of Object.keys(all).sort().slice(0, -KEEP_DAYS)) delete all[old];
  try {
    store.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage full: cost tracking just pauses */
  }
}

const money = (n: number) => (n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);

/** The text for Settings: today, then the last 7 days, then this month. */
export function costReport(store: Store, now = new Date()): string {
  const all = load(store);
  const line = (label: string, d?: Day) => {
    if (!d) return `${label}: nothing yet`;
    const note = d.talk.unpriced + d.model3d.unpriced ? " (GPT answers not priced)" : "";
    return `${label}: speech + drawing ${money(d.talk.usd)} · 3D models ${money(d.model3d.usd)} · total ${money(d.talk.usd + d.model3d.usd)}${note}`;
  };
  const sum = (keys: string[]): Day => {
    const t = { talk: empty(), model3d: empty() };
    for (const k of keys) {
      const d = all[k];
      if (!d) continue;
      for (const b of ["talk", "model3d"] as const) {
        t[b].usd += d[b].usd; t[b].input += d[b].input; t[b].output += d[b].output; t[b].answers += d[b].answers; t[b].unpriced += d[b].unpriced;
      }
    }
    return t;
  };
  const today = dayKey(now);
  const week = Array.from({ length: 7 }, (_, i) => dayKey(new Date(now.getTime() - i * 86400000)));
  const month = Object.keys(all).filter((k) => k.startsWith(today.slice(0, 7)));
  const t = all[today];
  return [
    line("Today", t),
    t ? `  ${t.talk.answers} answers · ${(t.talk.input + t.model3d.input).toLocaleString()} tokens in · ${(t.talk.output + t.model3d.output).toLocaleString()} out` : "",
    line("Last 7 days", sum(week)),
    line("This month", sum(month)),
    "Estimated from the API's token counts and list prices; your Anthropic console has the exact bill.",
  ].filter(Boolean).join("\n");
}
