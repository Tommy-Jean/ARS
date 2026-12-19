import { describe, expect, it } from "vitest";
import { costReport, priceOf, recordAnswer } from "../src/cost";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("daily API cost", () => {
  it("prices Haiku 5.5 and leaves GPT unpriced", () => {
    expect(priceOf("claude-haiku-5-5", { input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 })).toBeCloseTo(0.6);
    expect(priceOf("gpt-6.2-sol", { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })).toBeNull();
  });
  it("splits speech+drawing from 3D models by the share of the answer", () => {
    const s = mem();
    const day = new Date(2026, 11, 19, 10);
    recordAnswer(s, "claude-sonnet-5-5", { usage: { input: 0, output: 100_000, cacheRead: 0, cacheWrite: 0 }, raw: "x".repeat(100), modelChars: 25 }, day);
    const r = costReport(s, day);
    expect(r).toContain("Today: speech + drawing $0.75 · 3D models $0.25 · total $1.00");
  });
});
