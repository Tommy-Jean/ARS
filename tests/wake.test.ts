import { describe, expect, it } from "vitest";
import { matchWake } from "../src/wake";

describe("matchWake", () => {
  it("hears the ways speech recognition writes 'Hey ARS'", () => {
    for (const t of ["Hey ARS.", "hey, ars", "Hey arse!", "Hey ours.", "Hey, A.R.S.", "hey a r s", "Hey RS", "Hi ARS", "Okay ARS", "hey ares", "Hey arts.", "Hey, Ars?"]) {
      expect(matchWake(t).wake, t).toBe(true);
    }
  });

  it("returns the question said in the same breath", () => {
    expect(matchWake("Hey ARS, what is a mutex?")).toEqual({ wake: true, rest: "what is a mutex?" });
    expect(matchWake("Hey ARS.")).toEqual({ wake: true, rest: "" });
    // seen in CI: Moonshine hearing "Hey A R S, explain recursion."
    expect(matchWake("Hey rs, explain recursion.")).toEqual({ wake: true, rest: "explain recursion" });
    expect(matchWake("Hey, ours, what is a mutex?")).toEqual({ wake: true, rest: "what is a mutex?" });
  });

  it("does not wake on ordinary speech", () => {
    for (const t of ["hey, as I said", "the stars are out", "hey there", "cars are fast", "I hear Mars", "hey Siri", "yours truly", ""]) {
      expect(matchWake(t).wake, t).toBe(false);
    }
  });
});
