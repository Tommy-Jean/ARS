import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PERSONA, loadSettings, migrateLegacyKey, saveSettings, type StorageLike } from "../src/settings";

function fakeStorage(initial?: unknown): StorageLike & { raw(): string | null } {
  let v: string | null = initial === undefined ? null : JSON.stringify(initial);
  return {
    getItem: () => v,
    setItem: (_k, val) => void (v = val),
    raw: () => v,
  };
}

describe("settings no longer hold the API key", () => {
  it("loadSettings ignores a stored apiKey and the old single model (moves to Haiku/Sonnet)", () => {
    const s = loadSettings(fakeStorage({ apiKey: "sk-ant-old", model: "claude-sonnet-5-5", rate: 1.2 }));
    expect(s).toEqual({ fastModel: "claude-haiku-5-5", deepModel: "claude-sonnet-5-5", rate: 1.2, mode: "teach", voice: "bm_george", wake: true, persona: DEFAULT_PERSONA });
    expect("apiKey" in s).toBe(false);
  });

  it("loadSettings keeps saved models and mode, and rejects bad values", () => {
    expect(loadSettings(fakeStorage({ fastModel: "f", deepModel: "d", rate: 1, mode: "ideas", voice: "bf_emma", wake: false, persona: "grumpy" })))
      .toEqual({ fastModel: "f", deepModel: "d", rate: 1, mode: "ideas", voice: "bf_emma", wake: false, persona: "grumpy" });
    expect(loadSettings(fakeStorage({ voice: "someone_famous" })).voice).toBe("bm_george");
    expect(loadSettings(fakeStorage({ mode: "weird", rate: "fast" })).mode).toBe("teach");
    expect(loadSettings(fakeStorage("not an object")).rate).toBe(1);
  });

  it("saveSettings never writes a key", () => {
    const st = fakeStorage();
    saveSettings({ fastModel: "f", deepModel: "d", rate: 1, mode: "teach", voice: "bm_george", wake: true, persona: "p" }, st);
    expect(st.raw()).not.toMatch(/apiKey|sk-ant/);
  });
});

describe("migrateLegacyKey", () => {
  it("moves the key to the secure store, then removes it but keeps other settings", async () => {
    const st = fakeStorage({ apiKey: "sk-ant-old", model: "m", rate: 1.2 });
    const setKey = vi.fn().mockResolvedValue(undefined);
    expect(await migrateLegacyKey(st, setKey)).toBe(true);
    expect(setKey).toHaveBeenCalledWith("sk-ant-old");
    expect(st.raw()).not.toMatch(/apiKey|sk-ant/);
    expect(JSON.parse(st.raw()!)).toEqual({ model: "m", rate: 1.2 }); // other fields untouched
  });

  it("does NOT wipe the old key if saving to the secure store fails", async () => {
    const st = fakeStorage({ apiKey: "sk-ant-old", model: "m", rate: 1 });
    const setKey = vi.fn().mockRejectedValue(new Error("credential manager unavailable"));
    expect(await migrateLegacyKey(st, setKey)).toBe(false);
    expect(JSON.parse(st.raw()!).apiKey).toBe("sk-ant-old");
  });

  it("does nothing when there is no legacy key", async () => {
    const setKey = vi.fn();
    expect(await migrateLegacyKey(fakeStorage({ model: "m" }), setKey)).toBe(false);
    expect(await migrateLegacyKey(fakeStorage({ apiKey: "   " }), setKey)).toBe(false);
    expect(await migrateLegacyKey(fakeStorage(), setKey)).toBe(false);
    expect(setKey).not.toHaveBeenCalled();
  });
});
