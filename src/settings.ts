import { DEEP_MODEL, FAST_MODEL } from "./prompt";
import { DEFAULT_ENGINE, engineById, voiceFor } from "./tts-engines";

/** Bumped when the default voice changes, to move everyone to it once (2 = Pocket TTS). */
const VOICE_VERSION = 2;


export const DEFAULT_PERSONA = `You're a chill friend explaining things over coffee: relaxed, casual, warm, never stiff or lecture-y. A light touch of humour: the odd quip or playful aside, never at the expense of clarity.
The user's name is Tommy. Use it now and then, naturally (not every sentence).`;

/** Tommy, 2026-12-19: drop the "Bingpot!" catchphrase. Removed from personas saved before that too. */
export function withoutCatchphrase(persona: string): string {
  return persona.split("\n").filter((l) => !/bingpot/i.test(l)).join("\n").trim();
}
import type { Settings } from "./types";

const KEY = "ars.settings.v1";
const SETTINGS_VERSION = 2;
/** A Claude (claude-…) or OpenAI (gpt-…) model ID. */
export const MODEL_ID = /^(claude|gpt)-[a-z0-9.-]{1,90}$/i;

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
  // Version 2: Claude Haiku is the default again. Settings saved before that (the GPT-only
  // build) start on the new defaults; after that, any Claude or GPT model ID is kept.
  const fresh = s.v === SETTINGS_VERSION;
  const model = (v: unknown, d: string) => fresh && typeof v === "string" && MODEL_ID.test(v.trim()) ? v.trim() : d;
  return {
    fastModel: model(s.fastModel, FAST_MODEL),
    deepModel: model(s.deepModel, DEEP_MODEL),
    rate: typeof s.rate === "number" && s.rate > 0 ? s.rate : 1,
    mode: s.mode === "ideas" ? "ideas" : "teach",
    // Voice settings saved before Pocket TTS (no voiceV) move to the new default voice once.
    voiceEngine: s.voiceV === VOICE_VERSION ? engineById(s.voiceEngine as string).id : DEFAULT_ENGINE,
    voice: s.voiceV === VOICE_VERSION ? voiceFor(s.voiceEngine as string, s.voice) : engineById(DEFAULT_ENGINE).defaultVoice,
    wake: s.wake !== false,
    conversation: s.conversation !== false,
    freedom: s.freedom === true,
    persona: typeof s.persona === "string" && withoutCatchphrase(s.persona) ? withoutCatchphrase(s.persona).slice(0, 2000) : DEFAULT_PERSONA,
  };
}

/** Saves models, style and voice speed only. The API key never goes into web storage. */
export function saveSettings(s: Settings, store: StorageLike = localStorage): void {
  try {
    store.setItem(KEY, JSON.stringify({ v: SETTINGS_VERSION, fastModel: s.fastModel, deepModel: s.deepModel, rate: s.rate, mode: s.mode, voiceEngine: s.voiceEngine, voiceV: VOICE_VERSION, voice: s.voice, wake: s.wake, conversation: s.conversation, freedom: s.freedom === true, persona: s.persona }));
  } catch {
    /* storage full: the settings still apply until ARS restarts */
  }
}

/** Remove a v0 plaintext credential from web storage. Keys live only in Credential Manager. */
export function discardLegacyKey(store: StorageLike): boolean {
  const raw = readRaw(store);
  if (!Object.prototype.hasOwnProperty.call(raw, "apiKey")) return false;
  delete raw.apiKey;
  store.setItem(KEY, JSON.stringify(raw));
  return true;
}
