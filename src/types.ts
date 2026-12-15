/** A box on the captured screenshot, in 0..1 coordinates (origin top-left). */
export interface Highlight {
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
}

/** One beat of an explanation: words spoken while a visual is on screen. */
export interface Step {
  say: string;
  /** A complete, self-contained <svg>…</svg> (no scripts). Animated with SMIL/CSS. */
  svg?: string;
  highlights?: Highlight[];
}

export interface Lesson {
  title: string;
  steps: Step[];
}

export type Mode = "teach" | "ideas";

export interface Settings {
  apiKey: string;
  model: string;
  rate: number;
}
