import { describe, expect, it } from "vitest";
import { parseLesson, sentenceMs } from "../playground/lesson";
import { samples } from "../playground/samples";
import { parseLine } from "../src/protocol";

describe("visual playground transcript", () => {
  it("validates every built-in sample using the app parser", () => {
    for (const sample of samples) {
      const lesson = parseLesson(sample.source);
      expect(lesson.rejected, sample.name).toEqual([]);
      expect(lesson.steps.length).toBeGreaterThan(0);
      expect(lesson.steps.every(step => step.draws.every(line => parseLine(line) !== null))).toBe(true);
    }
  });
  it("routes scene changes before the following sentence, like Choreographer", () => {
    const line = 'DRAW {"k":"line","p":[0,0,30,30]}';
    const lesson = parseLesson(["TITLE Overview", "SAY First", "ZOOM Detail", line, "SAY Second", line, "BACK", "SAY Third", line].join("\n"));
    expect(lesson.steps.map(s => s.controls.map(c => c.k))).toEqual([["title"], ["zoom"], ["back"]]);
    expect(lesson.steps.map(s => s.draws)).toEqual([[line], [line], [line]]);
  });
  it("reports rejected line numbers, ignores NOTE and keeps accepted drawings", () => {
    const example = parseLesson('TITLE Test\r\n\r\nNOTE secret note\r\nSAY Example\r\nDRAW {oops}\r\nDRAW {"k":"circle","p":[50,50,20]}');
    expect(example.valid).toBe(4);
    expect(example.rejected).toEqual([{ line: 5, text: "DRAW {oops}" }]);
    expect(example.notes).toBe(1);
    expect(example.steps[0].draws.length).toBe(1);
  });
  it("warns about an unapplied trailing scene and accepts draw-only lessons", () => {
    expect(parseLesson("TITLE A\nSAY First\nZOOM Next").warnings[0]).toMatch(/Trailing/);
    expect(parseLesson('DRAW {"k":"circle","p":[10,10,4]}').steps[0].caption).toBe("");
    expect(parseLesson("TITLE Empty").steps[0].controls[0].k).toBe("title");
  });
  it("uses a bounded simulated speaking duration", () => {
    expect(sentenceMs("Short")).toBe(1100);
    expect(sentenceMs("word ".repeat(100))).toBe(10000);
  });
});
