import { beforeEach, describe, expect, it } from "vitest";
import { addEntry, formatLog, loadLog, verdict, type SpeedEntry } from "../src/speedlog";

const entry = (over: Partial<SpeedEntry> = {}): SpeedEntry => ({
  at: "2026-12-18T21:00:00.000Z", question: "how does a jet engine work", model: "claude-haiku-5-5",
  clip: 120, firstText: 900, firstSay: 1100, voice: 1600, window1: 1700, model3d: 9000, complete: 9500, voiceEnd: 15000,
  ...over,
});

describe("speed log", () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
    };
  });

  it("says when the 3D model was ready in time or late", () => {
    expect(verdict(entry())).toBe("3D ready 6.0s before the voice finished");
    expect(verdict(entry({ model3d: 25000 }))).toBe("3D LATE: arrived 10.0s after the voice finished");
    expect(verdict(entry({ model3d: null }))).toBe("");
  });

  it("keeps the last 30 answers, newest first when shown", () => {
    for (let i = 0; i < 35; i++) addEntry(entry({ question: `q${i}` }));
    expect(loadLog()).toHaveLength(30);
    const text = formatLog(loadLog());
    expect(text.indexOf("q34")).toBeLessThan(text.indexOf("q33"));
    expect(text).not.toContain("“q0”");
    expect(text).toContain("voice ends 15.0s");
  });

  it("explains an empty log", () => {
    expect(formatLog([])).toMatch(/No answers timed yet/);
  });
});
