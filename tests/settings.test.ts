import { describe, expect, it } from "vitest";
import { DEFAULT_PERSONA, loadSettings, discardLegacyKey, saveSettings, type StorageLike } from "../src/settings";

function fakeStorage(initial?: unknown): StorageLike & { raw(): string | null } {
  let v: string | null = initial === undefined ? null : JSON.stringify(initial);
  return { getItem: () => v, setItem: (_k, val) => void (v = val), raw: () => v };
}

describe("settings", () => {
  it("moves settings saved by the GPT-only build back to Haiku and Sonnet, keeping everything else", () => {
    const s = loadSettings(fakeStorage({fastModel:"gpt-6.2-sol",deepModel:"gpt-6.2-sol",rate:1.2,voice:"bf_emma",persona:"Be concise"}));
    expect(s).toEqual({fastModel:"claude-haiku-5-5",deepModel:"claude-sonnet-5-5",rate:1.2,mode:"teach",voiceEngine:"pocket",voice:"jean",wake:true,conversation:true,freedom:false,persona:"Be concise"});
  });
  it("after that, keeps any Claude or GPT model the user picked", () => {
    const st = fakeStorage();
    saveSettings({...loadSettings(st), fastModel:"gpt-6.2-sol", deepModel:"claude-opus-5-5", mode:"ideas", wake:false, persona:"grumpy"}, st);
    const s = loadSettings(st);
    expect(s.fastModel).toBe("gpt-6.2-sol");
    expect(s.deepModel).toBe("claude-opus-5-5");
    expect(s.persona).toBe("grumpy");
    expect(s.wake).toBe(false);
    expect(s.mode).toBe("ideas");
    saveSettings({...s, fastModel:"llama-3"}, st);
    expect(loadSettings(st).fastModel).toBe("claude-haiku-5-5");
    expect(loadSettings(fakeStorage({voice:"someone_famous"})).voice).toBe("jean");
    expect(loadSettings(fakeStorage({voiceV:2,voiceEngine:"pocket",voice:"someone_famous"})).voice).toBe("jean");
    expect(loadSettings(fakeStorage("not an object")).persona).toBe(DEFAULT_PERSONA);
  });
  it("moves voices saved before Pocket TTS to Jean once, then keeps the user's choice", () => {
    expect(loadSettings(fakeStorage({voiceEngine:"kokoro",voice:"bf_emma"}))).toMatchObject({voiceEngine:"pocket",voice:"jean"});
    const st = fakeStorage();
    saveSettings({...loadSettings(st), voiceEngine:"kokoro", voice:"bf_emma"}, st);
    expect(loadSettings(st)).toMatchObject({voiceEngine:"kokoro",voice:"bf_emma"});
    saveSettings({...loadSettings(st), voiceEngine:"pocket", voice:"michael"}, st);
    expect(loadSettings(st)).toMatchObject({voiceEngine:"pocket",voice:"michael"});
  });
  it("drops the Bingpot catchphrase from saved personas", () => {
    const s = loadSettings(fakeStorage({ persona: "Be chill.\nWhen Tommy gets it right, say \"Bingpot!\" often.\nUse his name." }));
    expect(s.persona).toBe("Be chill.\nUse his name.");
    expect(loadSettings(fakeStorage({ persona: "Say Bingpot!" })).persona).toBe(DEFAULT_PERSONA);
    expect(DEFAULT_PERSONA).not.toMatch(/bingpot/i);
  });
  it("saveSettings never writes a key", () => {
    const st=fakeStorage({apiKey:"sk-ant-old"});
    saveSettings(loadSettings(st),st);
    expect(st.raw()).not.toMatch(/apiKey|sk-ant/);
  });
  it("removes an old plaintext key from web storage, keeping unrelated settings", () => {
    const st = fakeStorage({apiKey:"sk-ant-old",rate:1.2,model:"claude-haiku-5-5"});
    expect(discardLegacyKey(st)).toBe(true);
    expect(JSON.parse(st.raw()!)).toEqual({rate:1.2,model:"claude-haiku-5-5"});
    expect(discardLegacyKey(st)).toBe(false);
  });
});
