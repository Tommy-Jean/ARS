import { DEFAULT_MODEL } from "./claude";
import type { Settings } from "./types";

const KEY = "ars.settings.v1";

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

function readRaw(store: StorageLike): Record<string, unknown> {
  try {
    const s = JSON.parse(store.getItem(KEY) ?? "{}");
    return s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function loadSettings(store: StorageLike = localStorage): Settings {
  const s = readRaw(store);
  return {
    model: typeof s.model === "string" && s.model ? s.model : DEFAULT_MODEL,
    rate: typeof s.rate === "number" ? s.rate : 1,
  };
}

/** Saves model and voice speed only. The API key never goes into web storage. */
export function saveSettings(s: Settings, store: StorageLike = localStorage): void {
  store.setItem(KEY, JSON.stringify({ model: s.model, rate: s.rate }));
}

/**
 * v0 kept the API key in local storage. If one is there, hand it to the secure
 * store and only then remove it. If saving fails, the old key is left untouched.
 * Returns true when a key was moved.
 */
export async function migrateLegacyKey(
  store: StorageLike,
  setKey: (key: string) => Promise<void>,
): Promise<boolean> {
  const raw = readRaw(store);
  const legacy = typeof raw.apiKey === "string" ? raw.apiKey.trim() : "";
  if (!legacy) return false;
  try {
    await setKey(legacy);
  } catch {
    return false;
  }
  delete raw.apiKey;
  store.setItem(KEY, JSON.stringify(raw));
  return true;
}
