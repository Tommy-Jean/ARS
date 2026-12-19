import { describe, expect, it } from "vitest";
import { recallContext, Sessions, wantsRecall } from "../src/sessions";
import { parseLine } from "../src/protocol";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("saved sessions", () => {
  it("keeps the conversation and each window's drawings, across restarts", () => {
    const store = mem();
    const a = new Sessions(store);
    const s = a.begin("Derivatives", Date.UTC(2026, 11, 18, 14));
    a.resetBoard(s, 1, "Derivatives");
    a.addDraws(s, 1, [{ k: "text", p: [40, 60], t: "slope", c: "white", s: 24 }]);
    a.resetBoard(s, 2, "Tangent line");
    a.setHistory(s, [{ role: "user", text: "what is a derivative" }, { role: "assistant", text: "SAY It's a slope." }]);
    const b = new Sessions(store);
    const back = b.get(s.id)!;
    expect(back.title).toBe("Derivatives");
    expect(back.boards.map((x) => x.box)).toEqual([1, 2]);
    expect(back.boards[0].cmds).toHaveLength(1);
    expect(back.history).toHaveLength(2);
  });
  it("hears recall requests and nothing else", () => {
    for (const q of ["pull up yesterday's calculus", "Can you reopen the lesson from Monday?", "bring back the board from earlier", "go back to where we left off last time"]) expect(wantsRecall(q), q).toBe(true);
    for (const q of ["what is a derivative", "open youtube", "how do I pull up a chair"]) expect(wantsRecall(q), q).toBe(false);
  });
  it("lists sessions newest first, numbered for RESUME", () => {
    const a = new Sessions(mem());
    const now = Date.UTC(2026, 11, 19, 12);
    const old = a.begin("Calculus", now - 86400000);
    a.addDraws(old, 1, [{ k: "clear" }]);
    a.setHistory(old, [{ role: "user", text: "x" }]);
    const ctx = recallContext(a.all(), now);
    expect(ctx.ids).toEqual([old.id]);
    expect(ctx.text).toContain('1 "Calculus" (yesterday');
    expect(parseLine("RESUME 1")).toEqual({ k: "resume", n: 1 });
    expect(parseLine("RESUME banana")).toBeNull();
  });
});
