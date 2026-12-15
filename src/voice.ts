/** Speech in/out for v0 using the webview's built-in engines. */

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

export function sttSupported(): boolean {
  return "SpeechRecognition" in window || "webkitSpeechRecognition" in window;
}

/** Start listening. Resolves with the final transcript when speech ends. */
export function listen(onInterim?: (t: string) => void): { stop(): void; done: Promise<string> } {
  const Ctor = ((window as unknown as Record<string, unknown>).SpeechRecognition ??
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as
    | (new () => Recognition)
    | undefined;
  if (!Ctor) throw new Error("Speech recognition isn't available here. Type your question instead.");
  const rec = new Ctor();
  rec.lang = navigator.language || "en-US";
  rec.interimResults = true;
  rec.continuous = false;
  let text = "";
  const done = new Promise<string>((resolve, reject) => {
    rec.onresult = (e) => {
      text = Array.from(e.results)
        .map((r) => r[0].transcript)
        .join(" ");
      onInterim?.(text);
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") resolve(text);
      else reject(new Error(`Speech recognition error: ${e.error}`));
    };
    rec.onend = () => resolve(text);
  });
  rec.start();
  return { stop: () => rec.stop(), done };
}

export function ttsSupported(): boolean {
  return "speechSynthesis" in window;
}

/** Speak a line; resolves when finished or cancelled. */
export function speak(text: string, rate = 1): Promise<void> {
  return new Promise((resolve) => {
    if (!ttsSupported()) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = rate;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

export function stopSpeaking(): void {
  if (ttsSupported()) speechSynthesis.cancel();
}
