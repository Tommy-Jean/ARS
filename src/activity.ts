// The Activity page (Settings): everything ARS did on the computer with computer freedom,
// newest first. Kept in the app's own storage, last 200 actions.
export type Act = { at: string; what: string; target: string; ok: boolean; note?: string };
export type Store = Pick<Storage, "getItem" | "setItem">;
const KEY = "ars.activity.v1";

export function logAct(store: Store, a: Omit<Act, "at">, now = new Date()): void {
  let list: Act[] = [];
  try { list = JSON.parse(store.getItem(KEY) ?? "[]"); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  list.push({ at: now.toISOString(), ...a, note: a.note?.slice(0, 200) });
  try { store.setItem(KEY, JSON.stringify(list.slice(-200))); } catch { /* full */ }
}

export function activityReport(store: Store): string {
  let list: Act[] = [];
  try { list = JSON.parse(store.getItem(KEY) ?? "[]"); } catch { list = []; }
  if (!Array.isArray(list) || !list.length) return "Nothing yet. With computer freedom on, every file ARS reads, creates, changes or deletes (and every page it opens) shows up here.";
  return list.slice().reverse().map((a) => {
    const t = new Date(a.at);
    const when = `${t.toLocaleDateString("en", { month: "short", day: "numeric" })} ${t.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}`;
    return `${when}  ${a.ok ? "✓" : "✗"} ${a.what} ${a.target}${a.note ? ` (${a.note})` : ""}`;
  }).join("\n");
}
