import { describe, expect, it } from "vitest";
import { boardContext, buildRequest, DEEP_MODEL, FAST_MODEL, DEEPER_PROMPT, REMINDER, systemText } from "../src/prompt";

const settings = { fastModel: FAST_MODEL, deepModel: DEEP_MODEL, rate: 1, mode: "teach" as const, voice: "bm_george", wake: true, persona: "Call the user Tommy. Say Bingpot." };

describe("provider-neutral request", () => {
  it("defaults to Haiku for answers and Sonnet for going deeper", () => {
    expect(FAST_MODEL).toBe("claude-haiku-5-5");
    expect(DEEP_MODEL).toBe("claude-sonnet-5-5");
    const r = buildRequest({ question: "what is a mutex", history: [], settings, deep: false });
    expect(r.model).toBe("claude-haiku-5-5");
    expect(r.deep).toBe(false);
    expect(r.max_tokens).toBe(8000);
    expect(Object.keys(r).sort()).toEqual(["deep", "max_tokens", "messages", "model", "system"]);
    expect(r.messages.at(-1)).toEqual({ role: "user", content: `what is a mutex\n${REMINDER}` });
    const d = buildRequest({ question: DEEPER_PROMPT, history: [], settings, deep: true });
    expect(d.model).toBe("claude-sonnet-5-5");
    expect(d.deep).toBe(true);
    expect(d.max_tokens).toBe(16000);
  });

  it("teaches the two-window order: quick answer, simple window 1, then the 3D model in window 2", () => {
    const t = systemText(buildRequest({ question: "how does a jet engine work?", history: [], settings, deep: false }));
    for (const s of ["TITLE", "KEEP", "SAY", "DRAW", "MODEL", "FOCUS", "ZOOM", "BACK", "PAGE", "OPEN", "NOTE", "THE ORDER", "WINDOW 1", "WINDOW 2", "PARTS",
      '"type":"part"', "gear", "piston", "crankshaft", "propeller", "fan", "turbine", "wing", "wheel", "\"move\"", "spin", "pump", '"graph"', '"scene3d"', '"sim"', "1000 x 600", "DREW", "write for the ear", "x squared"]) {
      expect(t).toContain(s);
    }
    // No folder instructions unless folders are shared.
    expect(t).not.toContain("SHARED FOLDERS");
    expect(systemText(buildRequest({ question: "q", history: [], settings: { ...settings, mode: "ideas" }, deep: false }))).not.toEqual(t);
  });

  it("stays short, because every word is read before the first word is spoken", () => {
    const t = systemText(buildRequest({ question: "q", history: [], settings, deep: false }));
    expect(t.length).toBeLessThan(12500);
  });

  it("lists shared folders and how to read them only when there are some", () => {
    const t = systemText(buildRequest({ question: "what's in my notes?", history: [], settings, deep: false, folders: ["C:\\Users\\Tommy\\Notes"] }));
    expect(t).toContain("SHARED FOLDERS");
    expect(t).toContain("C:\\Users\\Tommy\\Notes");
    expect(t).toContain("LIST <folder path>");
    expect(t).toContain("READ <file path>");
  });

  it("says what is in each window, after the question", () => {
    const r = buildRequest({
      question: "make the fan bigger", history: [], settings, deep: false,
      boardSlots: [{ box: 1, title: "Jet engine", active: true, content: "diagram: Intake → Compress" }, { box: 2, title: "3D jet", active: false, content: "3D model: Fan, Turbine" }],
    });
    const last = r.messages.at(-1)!.content;
    expect(last).toMatch(/^make the fan bigger/);
    expect(last).toContain('window 1 "Jet engine" (active): diagram: Intake → Compress');
    expect(last).toContain('window 2 "3D jet": 3D model: Fan, Turbine');
    expect(boardContext([])).toBe("");
  });

  it("keeps the instructions stable (cacheable) and the conversation bounded and ordered", () => {
    const history = Array.from({ length: 40 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text: `t${i}` }));
    const r = buildRequest({ question: "now", history, settings, deep: false, notes: ["The user is a nursing student"] });
    expect(r.messages.length).toBeLessThanOrEqual(13);
    expect(r.messages[0].role).toBe("user");
    expect(r.messages.at(-2)).toEqual({ role: "assistant", content: "t39" });
    expect(r.messages.at(-1)).toEqual({ role: "user", content: `now\n${REMINDER}` });
    expect(systemText(r)).toContain("The user is a nursing student");
    expect(systemText(r)).toContain("Call the user Tommy. Say Bingpot.");
    const next = buildRequest({ question: "another", history: [], settings, deep: false });
    expect(r.system.slice(0, 2)).toEqual(next.system.slice(0, 2));
  });

  it("adds a follow-up round (folder results) after the question", () => {
    const r = buildRequest({
      question: "summarise my notes", history: [], settings, deep: false, folders: ["C:\\Notes"],
      continuation: [{ role: "assistant", text: "SAY Let me look.\nLIST C:\\Notes" }, { role: "user", text: "[Results from the shared folders]\n..." }],
    });
    expect(r.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(r.messages[2].content).toContain("[Results from the shared folders]");
  });
});
