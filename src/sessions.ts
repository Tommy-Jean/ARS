// Saved sessions: every topic is kept as a recipe (the conversation + the drawing commands of
// each window), not as pictures, so "pull up yesterday's calculus" redraws the boards exactly
// and ARS carries on from there. Stored in the app's own web storage, newest 30.
import type { Box } from "./boxes";
import type { Turn } from "./prompt";
import type { DrawCmd } from "./protocol";

export type SavedBoard = { box: Box; title: string; cmds: DrawCmd[] };
export type Session = { id: string; title: string; startedAt: number; updatedAt: number; history: Turn[]; boards: SavedBoard[] };

const KEY = "ars.sessions.v1";
const MAX_SESSIONS = 30;
const MAX_CMDS_PER_BOARD = 80;
/** Web storage is about 5 MB per app (WebKitGTK); sessions get at most 1.5 MB of it. */
const MAX_BYTES = 1_500_000;

export type Store = Pick<Storage, "getItem" | "setItem">;

export class Sessions {
  private list: Session[] = [];

  constructor(private store: Store) {
    try {
      const v = JSON.parse(store.getItem(KEY) ?? "[]");
      if (Array.isArray(v)) this.list = v.filter((s) => s && typeof s.id === "string" && Array.isArray(s.boards));
    } catch {
      /* corrupted: start fresh */
    }
  }

  all(): Session[] {
    return this.list.slice();
  }

  get(id: string): Session | undefined {
    return this.list.find((s) => s.id === id);
  }

  /** A new topic started: a new saved session. */
  begin(title: string, now = Date.now()): Session {
    const s: Session = { id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, title, startedAt: now, updatedAt: now, history: [], boards: [] };
    this.list.push(s);
    this.save();
    return s;
  }

  /** A window was wiped and titled (new page, zoom, 3D model). */
  resetBoard(s: Session | null, box: Box, title: string): void {
    if (!s) return;
    s.boards = s.boards.filter((b) => b.box !== box);
    s.boards.push({ box, title, cmds: [] });
    if (box === 1) s.title = title;
    this.touch(s);
  }

  addDraws(s: Session | null, box: Box, cmds: DrawCmd[]): void {
    if (!s) return;
    let b = s.boards.find((x) => x.box === box);
    if (!b) s.boards.push((b = { box, title: box === 1 ? s.title : "…", cmds: [] }));
    for (const c of cmds) if (c.k !== "screen") b.cmds.push(c);
    if (b.cmds.length > MAX_CMDS_PER_BOARD) b.cmds = b.cmds.slice(-MAX_CMDS_PER_BOARD);
    this.touch(s);
  }

  /** After each answer: the conversation so far, so a reopened session continues from it. */
  setHistory(s: Session | null, history: Turn[]): void {
    if (!s) return;
    s.history = history.slice(-24);
    this.touch(s);
  }

  private touch(s: Session, now = Date.now()): void {
    s.updatedAt = now;
    this.save();
  }

  private save(): void {
    // Drop empty sessions (nothing said or drawn), then the oldest, until it fits.
    this.list = this.list.filter((s, i) => i === this.list.length - 1 || s.history.length || s.boards.some((b) => b.cmds.length));
    this.list = this.list.slice(-MAX_SESSIONS);
    let json = JSON.stringify(this.list);
    while (json.length > MAX_BYTES && this.list.length > 1) {
      this.list.shift();
      json = JSON.stringify(this.list);
    }
    try {
      this.store.setItem(KEY, json);
    } catch {
      /* storage full: sessions just won't persist */
    }
  }
}

/** Did Tommy ask to bring back an earlier session? ("pull up yesterday's calculus", "reopen last lesson") */
export function wantsRecall(q: string): boolean {
  return /\b(pull (it |that )?up|bring (it |that )?back|bring up|reopen|re-open|open (up )?(my|the|yesterday|last|that|our)|load|resume|go back to|continue (with |from )?(my|the|yesterday|last|our|where)|show me (my|the|yesterday|last|our) )/i.test(q)
    && /\b(yesterday|last (time|week|night|session|lesson|board)|earlier|before|session|lesson|board|from (mon|tues|wednes|thurs|fri|satur|sun)day|on (mon|tues|wednes|thurs|fri|satur|sun)day|ago|again|previous|where we (left|stopped))\b/i.test(q)
    || /\b(yesterday|last (night|week)|(mon|tues|wednes|thurs|fri|satur|sun)day)'s\b/i.test(q);
}

function when(t: number, now: number): string {
  const d = new Date(t);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(new Date(now)) - day(d)) / 86400000);
  const rel = days === 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? `${days} days ago, ${d.toLocaleDateString("en", { weekday: "long" })}` : d.toLocaleDateString("en", { month: "short", day: "numeric" });
  return `${rel} ${d.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}`;
}

/** The list Haiku picks from, newest first: `RESUME <n>` reopens one. */
export function recallContext(list: Session[], now = Date.now()): { text: string; ids: string[] } {
  const recent = list.filter((s) => s.boards.some((b) => b.cmds.length) || s.history.length).slice(-12).reverse();
  if (!recent.length) return { text: "[No saved sessions yet.]", ids: [] };
  const lines = recent.map((s, i) => `${i + 1} "${s.title}" (${when(s.startedAt, now)}${s.boards.length > 1 ? `, ${s.boards.length} windows` : ""})`);
  return {
    text: `[Saved sessions. If the user wants one back, write RESUME <number> as your first line: it redraws its windows and restores that conversation. Then KEEP and talk from there. ${lines.join("; ")}]`,
    ids: recent.map((s) => s.id),
  };
}
