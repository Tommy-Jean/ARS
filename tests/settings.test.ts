import { describe, expect, it, vi } from "vitest";
import { loadSettings, migrateLegacyKey, saveSettings, type StorageLike } from "../src/settings";

function fakeStorage(initial?: unknown): StorageLike & { raw(): string | null } {
  let v: string | null = initial === undefined ? null : JSON.stringify(initial);
  return {
    getItem: () => v,
    setItem: (_k, val) => void (v = val),
    raw: () => v,
  };
}

describe("settings no longer hold the API key", () => {
  it("loadSettings ignores a stored apiKey", () => {
    const s = loadSettings(fakeStorage({ apiKey: "sk-ant-old", model: "m", rate: 1.2 }));
    expect(s).toEqual({ model: "m", rate: 1.2 });
    expect("apiKey" in s).toBe(false);
  });

  it("saveSettings never writes a key", () => {
    const st = fakeStorage();
    saveSettings({ model: "m", rate: 1 }, st);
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
    expect(JSON.parse(st.raw()!)).toEqual({ model: "m", rate: 1.2 });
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
