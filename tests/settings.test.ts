import { describe, expect, it } from "vitest";
import { DEFAULT_PERSONA, loadSettings, discardLegacyKey, saveSettings, type StorageLike } from "../src/settings";

function fakeStorage(initial?: unknown): StorageLike & { raw(): string | null } {
  let v: string | null = initial === undefined ? null : JSON.stringify(initial);
  return { getItem: () => v, setItem: (_k, val) => void (v = val), raw: () => v };
}

describe("OpenAI settings migration", () => {
  it("switches both saved Claude models to Sol without losing personality, voice or speed", () => {
    const s = loadSettings(fakeStorage({apiKey:"sk-ant-old",fastModel:"claude-haiku-5-5",deepModel:"claude-fable-5-2",rate:1.2,voice:"bf_emma",persona:"Be concise"}));
    expect(s).toEqual({fastModel:"gpt-6.2-sol",deepModel:"gpt-6.2-sol",rate:1.2,mode:"teach",voice:"bf_emma",wake:true,persona:"Be concise"});
    expect("apiKey" in s).toBe(false);
  });
  it("preserves valid GPT model IDs and non-key settings", () => {
    const s = loadSettings(fakeStorage({fastModel:"gpt-6.2-sol",deepModel:"gpt-6.2-astra",rate:1,mode:"ideas",voice:"bf_emma",wake:false,persona:"grumpy"}));
    expect(s.deepModel).toBe("gpt-6.2-astra");
    expect(s.persona).toBe("grumpy");
    expect(s.wake).toBe(false);
    expect(s.mode).toBe("ideas");
    expect(loadSettings(fakeStorage({voice:"someone_famous"})).voice).toBe("bm_george");
    expect(loadSettings(fakeStorage("not an object")).persona).toBe(DEFAULT_PERSONA);
  });
  it("saveSettings never writes a key", () => {
    const st=fakeStorage({apiKey:"sk-ant-old"});
    saveSettings(loadSettings(st),st);
    expect(st.raw()).not.toMatch(/apiKey|sk-ant/);
  });
  it("removes the old plaintext key without importing it as OpenAI, keeping unrelated settings", () => {
    const st = fakeStorage({apiKey:"sk-ant-old",rate:1.2,model:"claude-haiku-5-5"});
    expect(discardLegacyKey(st)).toBe(true);
    expect(JSON.parse(st.raw()!)).toEqual({rate:1.2,model:"claude-haiku-5-5"});
    expect(discardLegacyKey(st)).toBe(false);
  });
});
