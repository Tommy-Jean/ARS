import { describe, expect, it } from "vitest";
import { engineById, voiceFor, ENGINES, DEFAULT_ENGINE, FALLBACK_ENGINE } from "../src/tts-engines";

describe("voice engines", () => {
  it("Pocket TTS (Jean, Michael) is the default, Kokoro the fallback", () => {
    expect(ENGINES.map((e) => e.id)).toEqual(["pocket", "kokoro"]);
    expect(DEFAULT_ENGINE).toBe("pocket");
    expect(FALLBACK_ENGINE).toBe("kokoro");
    expect(engineById("nope").id).toBe("pocket");
    expect(engineById("pocket").voices.map((v) => v.id)).toEqual(["jean", "michael"]);
  });
  it("a voice must belong to its engine", () => {
    expect(voiceFor("kokoro", "bf_emma")).toBe("bf_emma");
    expect(voiceFor("kokoro", "random")).toBe("bm_george");
    expect(voiceFor("pocket", "michael")).toBe("michael");
    expect(voiceFor("pocket", "bf_emma")).toBe("jean");
  });
});
