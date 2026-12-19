import { describe, expect, it } from "vitest";
import { answerPrompt, matchChoice, parseQuiz } from "../src/quiz";

describe("quiz cards", () => {
  const choices = ["The straight line, O(n)", "The steep curve, O(n squared)", "The flat curve, O(log n)"];
  it("reads a QUIZ line, and refuses broken ones", () => {
    expect(parseQuiz('{"q":"Which grows fastest?","choices":["A line","A curve"],"answer":1}')).toEqual({ k: "quiz", q: "Which grows fastest?", choices: ["A line", "A curve"], answer: 1 });
    expect(parseQuiz('{"q":"x?","choices":["a","b"],"answer":"B"}')?.answer).toBe(1);
    expect(parseQuiz('{"q":"x?","choices":["a"],"answer":0}')).toBeNull();
    expect(parseQuiz('{"q":"x?","choices":["a","b"],"answer":5}')).toBeNull();
    expect(parseQuiz("not json")).toBeNull();
  });
  it("understands a spoken answer: a letter, an ordinal, or the choice's words", () => {
    expect(matchChoice("B", choices)).toBe(1);
    expect(matchChoice("answer c", choices)).toBe(2);
    expect(matchChoice("the second one", choices)).toBe(1);
    expect(matchChoice("the last one", choices)).toBe(2);
    expect(matchChoice("The steep one", choices)).toBe(1);
    expect(matchChoice("I think the flat curve", choices)).toBe(2);
  });
  it("doesn't take a real question for an answer", () => {
    expect(matchChoice("why does the curve get steeper as n grows bigger and bigger over time", choices)).toBe(-1);
    expect(matchChoice("what is big O", choices)).toBe(-1);
  });
  it("tells the model whether the pick was right (decided by ARS, not by the model)", () => {
    const q = parseQuiz('{"q":"Which?","choices":["x","y"],"answer":0}')!;
    expect(answerPrompt(1, q, 1, { right: 0, total: 1 })).toContain("WRONG; the right answer is A) x");
    expect(answerPrompt(1, q, 0, { right: 1, total: 1 })).toContain("RIGHT");
  });
});
