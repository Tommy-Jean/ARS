export type Mode = "teach" | "ideas";

export interface Settings {
  fastModel: string;
  deepModel: string;
  rate: number;
  mode: Mode;
  /** Voice engine id (tts-engines.ts); Kokoro by default. */
  voiceEngine?: string;
  voice: string;
  wake: boolean;
  persona: string;
}
