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
  /** Conversation mode: talk over ARS and follow up without "Hey ARS" (mic stays open ~4 s after it finishes). */
  conversation?: boolean;
  /** Computer freedom: read his folders, create new files; changes and deletes need an Allow click. Off by default. */
  freedom?: boolean;
  persona: string;
}
