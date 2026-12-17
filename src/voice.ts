/** Speech in/out using the webview's built-in engines (Windows voices in WebView2). */

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

export function sttSupported(): boolean {
  return "SpeechRecognition" in window || "webkitSpeechRecognition" in window;
}

/** Start listening. Resolves with the final transcript when you stop talking. */
export function listen(onInterim?: (t: string) => void): { stop(): void; cancel(): void; done: Promise<string> } {
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => Recognition) | undefined;
  if (!Ctor) throw new Error("Speech recognition isn't available here. Type your question instead.");
  const rec = new Ctor();
  rec.lang = navigator.language || "en-US";
  rec.interimResults = true;
  rec.continuous = false;
  let text = "";
  let cancelled = false;
  const done = new Promise<string>((resolve, reject) => {
    rec.onresult = (e) => {
      text = Array.from(e.results).map((r) => r[0].transcript).join(" ");
      onInterim?.(text);
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") resolve(cancelled ? "" : text);
      else if (e.error === "not-allowed") reject(new Error("Microphone access was blocked. Allow it in Windows Settings > Privacy > Microphone, or type instead."));
      else reject(new Error(`Speech recognition error: ${e.error}. You can type instead.`));
    };
    rec.onend = () => resolve(cancelled ? "" : text);
  });
  rec.start();
  return {
    stop: () => rec.stop(),
    cancel: () => {
      cancelled = true;
      rec.abort();
    },
    done,
  };
}

const ttsOk = () => "speechSynthesis" in window;

/** Queue a sentence. Sentences play back to back; `onStart` fires when this one begins. */
export function say(text: string, rate: number, onStart?: () => void, onEnd?: () => void): void {
  if (!ttsOk()) {
    onStart?.();
    onEnd?.();
    return;
  }
  const u = new SpeechSynthesisUtterance(text);
  u.rate = rate;
  const v = preferredVoice();
  if (v) u.voice = v;
  u.onstart = () => onStart?.();
  u.onend = () => onEnd?.();
  u.onerror = () => onEnd?.();
  speechSynthesis.speak(u);
}

export function stopSpeaking(): void {
  if (ttsOk()) speechSynthesis.cancel();
}

export function speaking(): boolean {
  return ttsOk() && (speechSynthesis.speaking || speechSynthesis.pending);
}

let cached: SpeechSynthesisVoice | null | undefined;
/** Prefer Windows' natural (neural) voices in the user's language when they're installed. */
function preferredVoice(): SpeechSynthesisVoice | null {
  if (cached !== undefined) return cached;
  const voices = speechSynthesis.getVoices();
  if (!voices.length) return null; // not loaded yet: try again next sentence
  const lang = (navigator.language || "en").slice(0, 2).toLowerCase();
  const mine = voices.filter((v) => v.lang.toLowerCase().startsWith(lang));
  cached = mine.find((v) => /natural|online|neural/i.test(v.name)) ?? mine[0] ?? null;
  return cached;
}
