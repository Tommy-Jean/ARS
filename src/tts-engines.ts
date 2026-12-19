// The voice engines ARS can speak with. Swapping the voice model is one setting ("Voice engine"):
// add an engine here (its id, its voices, and how it loads in speaker.ts) and it shows up in Settings.
// Kokoro is the only engine today and the default. A future Orpheus engine would go here too
// (Apache-2.0 code, Llama-based weights: ship the Llama licence and credit with it).

export interface VoiceOption { id: string; name: string }

export interface TtsEngine {
  id: string;
  name: string;
  /** The Hugging Face repo whose tokenizer/voices ship inside the app (public/models). */
  model: string;
  voices: readonly VoiceOption[];
  defaultVoice: string;
}

export const ENGINES: readonly TtsEngine[] = [
  {
    id: "kokoro",
    name: "Kokoro (natural, local)",
    model: "onnx-community/Kokoro-82M-v1.0-ONNX",
    voices: [
      { id: "bm_george", name: "George · British, calm (default)" },
      { id: "bm_fable", name: "Fable · British, lighter" },
      { id: "bf_emma", name: "Emma · British" },
      { id: "af_heart", name: "Heart · American" },
    ],
    defaultVoice: "bm_george",
  },
];

export const DEFAULT_ENGINE = "kokoro";

export function engineById(id: string | undefined): TtsEngine {
  return ENGINES.find((e) => e.id === id) ?? ENGINES.find((e) => e.id === DEFAULT_ENGINE)!;
}

/** A voice that belongs to the engine, or the engine's default. */
export function voiceFor(engineId: string | undefined, voice: unknown): string {
  const e = engineById(engineId);
  return e.voices.some((v) => v.id === voice) ? (voice as string) : e.defaultVoice;
}
