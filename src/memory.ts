// What ARS remembers: the recent conversation (so follow-ups build on earlier answers, even after
// a restart) and notes the user asked it to keep. Stored in the app's own web storage.
import type { Turn } from "./prompt";

export type MemStore = Pick<Storage, "getItem" | "setItem">;

const KEY = "ars.memory.v1";
const MAX_EXCHANGES = 12;
const MAX_ANSWER_CHARS = 6000;
const MAX_NOTES = 40;

type Saved = { history: Turn[]; notes: string[] };

/** Older answers keep what was said and the structure, not every drawing coordinate. */
const compact = (raw: string) =>
  raw.split("\n").filter((l) => /^(TITLE|KEEP|SAY|PAGE|ZOOM|FOCUS|BACK)\b/.test(l)).join("\n");

export class Memory {
  private data: Saved;

  constructor(private store: MemStore) {
    this.data = { history: [], notes: [] };
    try {
      const v = JSON.parse(store.getItem(KEY) ?? "null");
      if (v && Array.isArray(v.history) && Array.isArray(v.notes)) this.data = v;
    } catch {
      /* corrupted: start fresh */
    }
  }

  private save(): void {
    try {
      this.store.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* storage full or unavailable: memory just won't persist */
    }
  }

  history(): Turn[] {
    return this.data.history.slice();
  }

  addExchange(question: string, answer: string): void {
    const h = this.data.history.map((t) => (t.role === "assistant" ? { ...t, text: compact(t.text) || t.text.slice(0, 400) } : t));
    h.push({ role: "user", text: question.slice(0, 2000) }, { role: "assistant", text: answer.slice(0, MAX_ANSWER_CHARS) });
    this.data.history = h.slice(-MAX_EXCHANGES * 2);
    this.save();
  }

  newTopic(): void {
    this.data.history = [];
    this.save();
  }

  notes(): string[] {
    return this.data.notes.slice();
  }

  addNote(note: string): void {
    const n = note.trim().replace(/[.\s]+$/, "");
    if (!n) return;
    const key = n.toLowerCase();
    if (this.data.notes.some((x) => x.toLowerCase() === key)) return;
    this.data.notes = [...this.data.notes, n].slice(-MAX_NOTES);
    this.save();
  }

  forgetNotes(): void {
    this.data.notes = [];
    this.save();
  }
}
