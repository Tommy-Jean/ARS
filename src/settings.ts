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
  // Older ARS versions persisted Claude IDs. Never send those to OpenAI.
  const model = (v: unknown, d: string) => typeof v === "string" && /^gpt-[a-z0-9.-]+$/i.test(v.trim()) ? v.trim() : d;
  return {
    fastModel: model(s.fastModel, FAST_MODEL),
    deepModel: model(s.deepModel, DEEP_MODEL),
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

/** Remove a v0 plaintext credential; never migrate an Anthropic key to OpenAI.
 * The old native Credential Manager entry is left intact for rollback. */
export function discardLegacyKey(store: StorageLike): boolean {
  const raw = readRaw(store);
  if (!Object.prototype.hasOwnProperty.call(raw, "apiKey")) return false;
  delete raw.apiKey;
  store.setItem(KEY, JSON.stringify(raw));
  return true;
}
