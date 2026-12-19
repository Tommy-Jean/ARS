import { describe, expect, it } from "vitest";
import { engineById, voiceFor, ENGINES } from "../src/tts-engines";

describe("voice engines", () => {
  it("Kokoro is the default and only engine", () => {
    expect(ENGINES.map((e) => e.id)).toEqual(["kokoro"]);
    expect(engineById("nope").id).toBe("kokoro");
  });
  it("a voice must belong to its engine", () => {
    expect(voiceFor("kokoro", "bf_emma")).toBe("bf_emma");
    expect(voiceFor("kokoro", "random")).toBe("bm_george");
  });
});
