import { describe, expect, it } from "vitest";
import { intentOf, isEcho, stripEcho } from "../src/intents";

describe("talking over ARS", () => {
  it("pause, resume, stop, replay and clear, in everyday wording", () => {
    for (const t of ["Wait.", "Hold on!", "One sec", "hang on a second", "Hey ARS, wait", "give me a minute", "stop for a sec"]) expect(intentOf(t), t).toBe("pause");
    for (const t of ["Go.", "go on", "Okay, keep going.", "continue", "alright go ahead", "carry on"]) expect(intentOf(t), t).toBe("resume");
    for (const t of ["Stop.", "never mind", "Shut up"]) expect(intentOf(t), t).toBe("stop");
    for (const t of ["Say that again?", "can you repeat that", "what did you just say"]) expect(intentOf(t), t).toBe("replay");
    for (const t of ["Clear it.", "close the boards", "clear everything"]) expect(intentOf(t), t).toBe("clear");
  });
  it("real questions interrupt; filler noises don't", () => {
    expect(intentOf("wait, what's a derivative?")).toBe("ask");
    expect(intentOf("What's a derivative?")).toBe("ask");
    expect(intentOf("make the fan red")).toBe("ask");
    expect(intentOf("uh")).toBe("noise");
    expect(intentOf("Yeah.")).toBe("noise");
  });
  it("spots ARS hearing itself", () => {
    expect(isEcho("the fan pulls air in", ["So the fan pulls the air in, and the turbine spins it."])).toBe(true);
    expect(isEcho("why is the turbine hot", ["So the fan pulls the air in."])).toBe(false);
  });
});

describe("echo of ARS's own voice", () => {
  const answer = ["A derivative tells you how fast something changes.", "The integral adds up all the little pieces under the curve."];
  it("keeps a real follow-up that reuses the topic's words", () => {
    expect(isEcho("what's the difference between a derivative and an integral", answer)).toBe(false);
  });
  it("still drops ARS's own sentence coming back, even garbled", () => {
    expect(isEcho("the integral adds up all the little pieces", answer)).toBe(true);
    expect(isEcho("a derivative tells you how fast some thing changes", answer)).toBe(true);
  });
  it("keeps Tommy's words when they land after ARS's voice in one recording", () => {
    expect(stripEcho("adds up all the little pieces under the curve wait why is it called an integral", answer)).toBe("wait why is it called an integral");
    expect(stripEcho("the integral adds up all the little pieces", answer)).toBeNull();
  });
});
