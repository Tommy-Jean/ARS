import { describe, expect, it } from "vitest";
import { Memory } from "../src/memory";

function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe("Memory", () => {
  it("keeps the conversation across restarts", () => {
    const s = store();
    new Memory(s).addExchange("what is DNS", "TITLE DNS\nSAY It finds addresses.\nDRAW {}");
    const m2 = new Memory(s);
    expect(m2.history()).toEqual([
      { role: "user", text: "what is DNS" },
      { role: "assistant", text: "TITLE DNS\nSAY It finds addresses.\nDRAW {}" },
    ]);
  });

  it("keeps the drawings only for the latest answer, and caps length", () => {
    const m = new Memory(store());
    m.addExchange("q1", "TITLE A\nSAY one.\nDRAW {\"k\":\"line\"}");
    m.addExchange("q2", "TITLE B\nSAY two.\nDRAW {\"k\":\"box\"}");
    const h = m.history();
    expect(h[1].text).toBe("TITLE A\nSAY one.");
    expect(h[3].text).toContain("DRAW");
    for (let i = 0; i < 30; i++) m.addExchange(`q${i}`, "SAY x.");
    expect(m.history().length).toBeLessThanOrEqual(24);
    expect(m.history()[0].role).toBe("user");
  });

  it("remembers notes, without duplicates, until forgotten", () => {
    const s = store();
    const m = new Memory(s);
    m.addNote("The user is a nursing student");
    m.addNote("the user is a nursing student.");
    m.addNote("Prefers metric units");
    expect(new Memory(s).notes()).toEqual(["The user is a nursing student", "Prefers metric units"]);
    m.forgetNotes();
    expect(new Memory(s).notes()).toEqual([]);
  });

  it("new topic clears the conversation but keeps notes", () => {
    const m = new Memory(store());
    m.addExchange("q", "SAY a.");
    m.addNote("likes diagrams");
    m.newTopic();
    expect(m.history()).toEqual([]);
    expect(m.notes()).toEqual(["likes diagrams"]);
  });

  it("survives corrupted storage", () => {
    const s = store();
    s.setItem("ars.memory.v1", "{not json");
    expect(new Memory(s).history()).toEqual([]);
  });
});

describe("feedback notes edited in Settings", () => {
  it("keeps one note per line, drops blanks, bullets and duplicates", () => {
    const store = new Map<string, string>();
    const m = new Memory({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) });
    m.addNote("Tommy is a nursing student");
    m.setNotes(["• Feedback: talk less, draw more", "", "Tommy is a nursing student", "tommy is a nursing student"]);
    expect(m.notes()).toEqual(["Feedback: talk less, draw more", "Tommy is a nursing student"]);
  });
});
