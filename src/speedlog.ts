// Speed log: the timings of the last answers, kept on this PC so Tommy can copy them out
// (Settings → Speed log) and see where an answer was slow. All times are from the moment he
// finished asking. Nothing here leaves the computer.

export interface SpeedEntry {
  at: string; // ISO time of the question
  question: string;
  model: string;
  clip: number | null; // instant first-word clip
  firstText: number | null; // first text from the API
  firstSay: number | null; // first SAY line received
  voice: number | null; // voice actually starts
  window1: number | null; // first drawing in window 1
  model3d: number | null; // 3D model arrives in window 2
  complete: number | null; // whole answer received
  voiceEnd: number | null; // last word spoken
}

const KEY = "ars-speed-log";
const MAX = 30;

const s = (ms: number | null) => (ms === null ? "—" : `${(ms / 1000).toFixed(1)}s`);

/** One plain-language verdict: did the 3D model make it while ARS was still talking? */
export function verdict(e: SpeedEntry): string {
  if (e.model3d === null || e.voiceEnd === null) return "";
  const gap = e.model3d - e.voiceEnd;
  return gap <= 0
    ? `3D ready ${s(-gap)} before the voice finished`
    : `3D LATE: arrived ${s(gap)} after the voice finished`;
}

export function formatEntry(e: SpeedEntry): string {
  const q = e.question.length > 70 ? `${e.question.slice(0, 67)}…` : e.question;
  const v = verdict(e);
  return [
    `${e.at.replace("T", " ").slice(0, 19)}  ${e.model}  “${q}”`,
    `  clip ${s(e.clip)} | API first text ${s(e.firstText)} | first SAY ${s(e.firstSay)} | voice starts ${s(e.voice)}`,
    `  window 1 ${s(e.window1)} | 3D ${s(e.model3d)} | answer complete ${s(e.complete)} | voice ends ${s(e.voiceEnd)}${v ? `  →  ${v}` : ""}`,
  ].join("\n");
}

export function formatLog(entries: SpeedEntry[]): string {
  if (!entries.length) return "No answers timed yet. Ask ARS something, then come back here.";
  return `ARS speed log (newest first, times from the end of your question)\n\n${entries
    .slice()
    .reverse()
    .map(formatEntry)
    .join("\n\n")}`;
}

function store(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadLog(): SpeedEntry[] {
  try {
    const raw = store()?.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function addEntry(e: SpeedEntry): SpeedEntry[] {
  const list = [...loadLog(), e].slice(-MAX);
  try {
    store()?.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked: the log is a nice-to-have */
  }
  return list;
}
