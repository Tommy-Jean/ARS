import { DEEP_MODEL, FAST_MODEL } from "./prompt";

const VOICE_IDS = ["bm_george", "bm_fable", "bf_emma", "af_heart"];

export const DEFAULT_PERSONA = `You're a chill friend explaining things over coffee: relaxed, casual, warm, never stiff or lecture-y. A light touch of humour: the odd quip or playful aside, never at the expense of clarity.
The user's name is Tommy. Use it now and then, naturally (not every sentence).
When something clicks, or Tommy gets it right, say "Bingpot!" instead of "bingo" or "exactly" (often, but not in every answer).`;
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
  const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v.trim() : d);
  return {
    // The old single "model" setting is deliberately not carried over: answers now
    // start on the fast model, and the deep model is a button away.
    fastModel: str(s.fastModel, FAST_MODEL),
    deepModel: str(s.deepModel, DEEP_MODEL),
    rate: typeof s.rate === "number" && s.rate > 0 ? s.rate : 1,
    mode: s.mode === "ideas" ? "ideas" : "teach",
    voice: VOICE_IDS.includes(s.voice as string) ? (s.voice as string) : "bm_george",
    wake: s.wake !== false,
    persona: typeof s.persona === "string" && s.persona.trim() ? s.persona.slice(0, 2000) : DEFAULT_PERSONA,
  };
}

/** Saves models, style and voice speed only. The API key never goes into web storage. */
export function saveSettings(s: Settings, store: StorageLike = localStorage): void {
  store.setItem(KEY, JSON.stringify({ fastModel: s.fastModel, deepModel: s.deepModel, rate: s.rate, mode: s.mode, voice: s.voice, wake: s.wake, persona: s.persona }));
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
