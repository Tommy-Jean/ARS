// The orb: always on top. Click it (or Ctrl+Alt+A, or say "Hey ARS") and ask. The answer
// is spoken by a local voice and drawn on explanation boxes, each drawing timed to its sentence.
import { emitTo, listen as onEvent } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  askStream, clearApiKey, hasApiKey, hideBoard, hideExtraBoards, inApp, openBoard, quitApp, setApiKey, setBarSize, startWatch,
  stopWatch,
} from "./bridge";
import { BoxRouter, type Box, type BoxAction } from "./boxes";
import { Choreographer } from "./choreo";
import { Memory } from "./memory";
import { isScene, type SceneCmd } from "./protocol";
import { Mic } from "./mic";
import { Orb, type OrbMode } from "./orb";
import { buildRequest, DEEPER_PROMPT } from "./prompt";
import { answerDiagnostics, runAnswer } from "./session";
import { DEFAULT_PERSONA, loadSettings, migrateLegacyKey, saveSettings } from "./settings";
import { Speaker, VOICES } from "./speaker";
import type { Mode } from "./types";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = $("root");
const bubble = $("bubble");
const caption = $("caption");
const statusEl = $("status");
const meter = $("meter");
const askForm = $<HTMLFormElement>("ask-form");
const askInput = $<HTMLInputElement>("ask");
const eyeBtn = $<HTMLButtonElement>("eye");
const deeperBtn = $<HTMLButtonElement>("deeper");
const settingsForm = $<HTMLFormElement>("settings");

let settings = loadSettings();
const memory = new Memory(localStorage);
let watching = false;
let keySaved = false;
let inflight: AbortController | null = null;
let choreo: Choreographer | null = null;
let gen = 0;
let hideTimer = 0;
let listening = false;

const speaker = new Speaker();
speaker.voice = settings.voice;
speaker.speed = settings.rate;
const mic = new Mic();
mic.wakeEnabled = settings.wake;
let micLevel = 0;
mic.onLevel = (v) => (micLevel = v);

const orb = new Orb($<HTMLCanvasElement>("orb"));
orb.level = () => (orb.mode === "listening" ? micLevel : speaker.level());
const setOrb = (m: OrbMode) => (orb.mode = m);

// The window is exactly as big as what's showing, so it never blocks clicks behind it.
if (inApp()) {
  new ResizeObserver(() => {
    const r = root.getBoundingClientRect();
    void setBarSize(Math.ceil(r.width), Math.ceil(r.height)).catch(() => {});
  }).observe(root);
}

// --- the bubble -----------------------------------------------------------------------
function show(text: string, status = "", error = false): void {
  clearTimeout(hideTimer);
  caption.textContent = text;
  statusEl.textContent = status;
  bubble.classList.toggle("err", error);
  bubble.hidden = false;
}
function hideSoon(ms = 6000): void {
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    if (!speaker.speaking && !inflight && !listening) bubble.hidden = true;
  }, ms);
}
function meterLoop(): void {
  meter.classList.toggle("on", listening);
  if (listening) (meter.firstElementChild as HTMLElement).style.width = `${Math.round(micLevel * 100)}%`;
  requestAnimationFrame(meterLoop);
}
meterLoop();

// --- explanation boxes ------------------------------------------------------------------
// Box 1 holds the main explanation; ZOOM opens box 2 or 3 for a sub-concept, BACK returns.
// Everything sent to the boxes goes through one ordered chain, so opening a box can't be
// overtaken by the drawings queued after it.
const router = new BoxRouter();
let boxChain: Promise<string> = Promise.resolve("board");
let latestAudit = "";

function toBox(event: string, payload?: unknown): void {
  if (!inApp()) return;
  boxChain = boxChain.then(async (label) => {
    await emitTo(label, event, payload).catch(() => {});
    return label;
  });
}
function applyBox(a: BoxAction): void {
  if (!inApp()) return;
  boxChain = boxChain.then(async (prev) => {
    const label = await openBoard(a.box).catch(() => prev);
    if (a.reset !== undefined) await emitTo(label, "board:reset", { title: a.reset }).catch(() => {});
    if (latestAudit) await emitTo(label,"board:diagnostics",latestAudit).catch(()=>{});
    return label;
  });
}
// A box's ✕ was pressed: forget what it showed.
if (inApp()) {
  void onEvent<string>("ars:board-closed", (e) => {
    const n = e.payload === "board-2" ? 2 : e.payload === "board-3" ? 3 : 1;
    router.closed(n as Box);
    boxChain = boxChain.then((label) => (n === 1 || label === e.payload ? "board" : label));
  });
}

function scene(sc: SceneCmd): void {
  if (sc.k === "zoom") applyBox(router.zoom(sc.t || "…"));
  else if (sc.k === "back") applyBox(router.back());
  else applyBox(router.page(sc.t || "…"));
}

function setDeeper(available: boolean, running = false): void {
  deeperBtn.disabled = !available || running;
  deeperBtn.title = running ? "Thinking deeper…" : "Go deeper (Sonnet thinks it through)";
  toBox("board:deep", { available, running });
}

function setWatching(on: boolean): void {
  watching = on;
  eyeBtn.setAttribute("aria-pressed", String(on));
  eyeBtn.title = on ? "Watching your screen. Click to stop." : "Watch my screen";
}
async function ensureWatching(): Promise<void> {
  if (watching) return;
  try {
    await startWatch();
    setWatching(true);
  } catch (e) {
    show(`Couldn't start watching the screen: ${(e as Error).message}`, "", true);
  }
}

// --- asking --------------------------------------------------------------------------------
function cancel(): void {
  gen++;
  inflight?.abort();
  inflight = null;
  choreo?.stop();
  choreo = null;
  speaker.stop();
}

async function ask(question: string, deep = false): Promise<void> {
  question = question.trim();
  if (!question) return;
  if (!keySaved) return openSettings("Add your Anthropic API key to start.");
  cancel();
  latestAudit = "";
  const my = gen;
  const ctl = new AbortController();
  inflight = ctl;
  askForm.hidden = true;
  setDeeper(false, deep);
  setOrb("thinking");
  show(deep ? "Thinking it through…" : `“${question}”`, deep ? settings.deepModel : watching ? "looking at your screen…" : "thinking…");
  // With drawings already up, wait for the model's first line: KEEP adds to them, TITLE
  // means a new subject and wipes them. With nothing up, start a fresh box right away.
  const boards = router.onScreen();
  let pendingStart = boards.length > 0;
  if (!pendingStart) applyBox(deep ? router.keep() : router.start("…"));
  toBox("board:status", { text: deep ? "thinking deeper…" : "thinking…", kind: "thinking" });
  if(inApp()) for(const label of ["board","board-2","board-3"]) void emitTo(label,"board:diagnostics","").catch(()=>{});

  const c = new Choreographer(
    speaker,
    (cmds, ms) => toBox("board:play", { cmds, ms }),
    () => performance.now(),
    scene,
    (text) => {
      if (my !== gen) return;
      setOrb("speaking");
      show(text, deep ? "going deeper" : "");
    },
    () => {
      if (my !== gen) return;
      setOrb("idle");
      hideSoon();
    },
  );
  choreo = c;

  let first = true;
  try {
    const request = buildRequest({ question, history: memory.history(), settings, deep, notes: memory.notes(), boards });
    const res = await runAnswer({
      body: request,
      frames: watching,
      stream: askStream,
      signal: ctl.signal,
      onCmd: (cmd) => {
        if (my !== gen) return;
        if (pendingStart) {
          pendingStart = false;
          if (cmd.k === "title" && !deep) {
            void hideExtraBoards().catch(() => {});
            applyBox(router.start(cmd.t));
          } else applyBox(router.keep());
        }
        if (first) {
          first = false;
          toBox("board:status", { text: "explaining", kind: "live" });
        }
        if (cmd.k === "keep") return;
        if (cmd.k === "title") {
          router.setTitle(cmd.t);
          toBox("board:title", cmd.t);
        }
        else if (cmd.k === "say") c.say(cmd.t);
        else if (cmd.k === "note") memory.addNote(cmd.t);
        else if (isScene(cmd)) c.scene(cmd);
        else c.draw(cmd);
      },
    });
    if (my !== gen) return;
    c.finish();
    memory.addExchange(question, res.raw);
    const t = res.visual.firstDrawMs !== null ? `${(res.visual.firstDrawMs / 1000).toFixed(1)}s to DRAW` : "No DRAW received";
    toBox("board:status", { text: t, kind: "done" });
    const effort=(request.output_config as {effort?:string}|undefined)?.effort??"default";
    const audit=answerDiagnostics(res,request.model,effort);
    latestAudit=audit;
    // Queue with resets. Later ZOOM events also receive latestAudit in applyBox.
    if(inApp()) boxChain=boxChain.then(async current=>{
      if(my===gen) await Promise.all(["board","board-2","board-3"].map(label=>emitTo(label,"board:diagnostics",audit).catch(()=>{})));
      return current;
    });
    setDeeper(true);
    if (!speaker.speaking) {
      setOrb("idle");
      hideSoon();
    }
  } catch (e) {
    if (my !== gen || (e as Error).name === "AbortError") return;
    setOrb("error");
    show((e as Error).message, "", true);
    toBox("board:status", { text: "error", kind: "error" });
    setDeeper(memory.history().length > 0);
    window.setTimeout(() => orb.mode === "error" && setOrb("idle"), 4000);
  } finally {
    if (inflight === ctl) inflight = null;
  }
}

function goDeeper(): void {
  if (memory.history().length) void ask(DEEPER_PROMPT, true);
}

// --- talking --------------------------------------------------------------------------------
/** Record a question and ask it. Watching the screen starts at the same moment. */
async function talk(): Promise<void> {
  if (listening) {
    mic.endQuestion();
    return;
  }
  cancel();
  speaker.unlock();
  void ensureWatching();
  listening = true;
  setOrb("listening");
  show("Listening…", watching ? "watching your screen" : "");
  try {
    const text = await mic.listenQuestion();
    listening = false;
    if (!text) {
      setOrb("idle");
      show("I didn't catch that.", "click the orb or say “Hey ARS” to try again");
      hideSoon(3000);
      return;
    }
    await ask(text);
  } catch (e) {
    listening = false;
    setOrb("error");
    show((e as Error).message, "", true);
    window.setTimeout(() => orb.mode === "error" && setOrb("idle"), 4000);
  }
}

mic.onWake = (rest) => {
  if (listening) return;
  void ensureWatching();
  if (rest.split(/\s+/).filter(Boolean).length >= 3) void ask(rest); // "Hey ARS, what is…" in one go
  else void talk();
};

// Click the orb to talk; drag it to move; right-click to type.
const orbCanvas = $<HTMLCanvasElement>("orb");
let down: { x: number; y: number } | null = null;
orbCanvas.addEventListener("pointerdown", (e) => {
  if (e.button === 0) down = { x: e.screenX, y: e.screenY };
});
orbCanvas.addEventListener("pointermove", (e) => {
  if (down && Math.hypot(e.screenX - down.x, e.screenY - down.y) > 5) {
    down = null;
    if (inApp()) void getCurrentWindow().startDragging();
  }
});
orbCanvas.addEventListener("pointerup", (e) => {
  if (down && e.button === 0) void talk();
  down = null;
});
orbCanvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  openTyping();
});

function openTyping(): void {
  settingsForm.hidden = true;
  askForm.hidden = false;
  askInput.focus();
}
$("type-btn").addEventListener("click", () => (askForm.hidden ? openTyping() : (askForm.hidden = true)));
askForm.addEventListener("submit", (e) => {
  e.preventDefault();
  speaker.unlock();
  const q = askInput.value;
  askInput.value = "";
  void ask(q);
});
eyeBtn.addEventListener("click", async () => {
  if (watching) {
    await stopWatch().catch(() => {});
    setWatching(false);
  } else await ensureWatching();
});
deeperBtn.addEventListener("click", goDeeper);
$("new-topic").addEventListener("click", () => {
  cancel();
  memory.newTopic();
  setDeeper(false);
  router.closed(1);
  boxChain = boxChain.then(() => "board");
  void hideBoard().catch(() => {});
  setOrb("idle");
  show("New topic. I still remember your notes.", "");
  hideSoon(2500);
});
$("close").addEventListener("click", () => void quitApp());

window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!settingsForm.hidden) closeSettings();
  else if (!askForm.hidden) askForm.hidden = true;
  else {
    mic.cancelQuestion();
    cancel();
    setOrb("idle");
    bubble.hidden = true;
  }
});

if (inApp()) {
  void onEvent("ars-hotkey", () => void talk());
  void onEvent("ars:deeper", goDeeper);
  void onEvent("ars:cancel", () => {
    cancel();
    setOrb("idle");
  });
  void onEvent<string>("ars-watch", (e) => {
    setWatching(false);
    show(e.payload, "", true);
  });
}

// --- settings ---------------------------------------------------------------------------------
const keyInput = $<HTMLInputElement>("api-key");
const keyStatus = $("key-status");
const removeKeyBtn = $<HTMLButtonElement>("remove-key");
const voiceSel = $<HTMLSelectElement>("voice");
for (const v of VOICES) voiceSel.append(new Option(v.name, v.id));

function renderKeyState(): void {
  keyStatus.textContent = keySaved
    ? "A key is saved in Windows Credential Manager. Type a new one to replace it."
    : "No key saved yet.";
  keyInput.placeholder = keySaved ? "saved - type to replace" : "sk-ant-…";
  removeKeyBtn.hidden = !keySaved;
}

function openSettings(message?: string): void {
  keyInput.value = ""; // the key is never shown or read back
  $<HTMLInputElement>("fast-model").value = settings.fastModel;
  $<HTMLInputElement>("deep-model").value = settings.deepModel;
  $<HTMLSelectElement>("mode").value = settings.mode;
  $<HTMLInputElement>("rate").value = String(settings.rate);
  $<HTMLInputElement>("wake").checked = settings.wake;
  $<HTMLTextAreaElement>("persona").value = settings.persona;
  voiceSel.value = settings.voice;
  renderKeyState();
  renderNotes();
  if (message) keyStatus.textContent = message;
  bubble.hidden = true;
  askForm.hidden = true;
  settingsForm.hidden = false;
}
function closeSettings(): void {
  keyInput.value = "";
  settingsForm.hidden = true;
}

function renderNotes(): void {
  const notes = memory.notes();
  const el = $("notes");
  el.textContent = notes.length ? notes.map((n) => `• ${n}`).join("\n") : "Nothing yet. Tell ARS things like “remember I'm a nursing student”.";
  $<HTMLButtonElement>("forget-notes").hidden = !notes.length;
}
$("forget-notes").addEventListener("click", () => {
  memory.forgetNotes();
  renderNotes();
});

$("settings-btn").addEventListener("click", () => (settingsForm.hidden ? openSettings() : closeSettings()));
$("cancel-settings").addEventListener("click", closeSettings);
$("test-voice").addEventListener("click", () => {
  speaker.unlock();
  speaker.stop();
  speaker.voice = voiceSel.value;
  speaker.speed = Number($<HTMLInputElement>("rate").value) || 1;
  speaker.say("Good afternoon. Ask me anything, and I'll draw it for you.", () => setOrb("speaking"), () => setOrb("idle"));
});
removeKeyBtn.addEventListener("click", async () => {
  try {
    await clearApiKey();
    keySaved = false;
    renderKeyState();
  } catch (e) {
    keyStatus.textContent = (e as Error).message;
  }
});
settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const newKey = keyInput.value.trim();
  if (newKey) {
    try {
      await setApiKey(newKey);
      keySaved = true;
    } catch (err) {
      keyStatus.textContent = (err as Error).message;
      return;
    }
  }
  settings = {
    fastModel: $<HTMLInputElement>("fast-model").value.trim() || settings.fastModel,
    deepModel: $<HTMLInputElement>("deep-model").value.trim() || settings.deepModel,
    mode: $<HTMLSelectElement>("mode").value as Mode,
    rate: Number($<HTMLInputElement>("rate").value) || 1,
    voice: voiceSel.value,
    wake: $<HTMLInputElement>("wake").checked,
    persona: $<HTMLTextAreaElement>("persona").value.trim() || DEFAULT_PERSONA,
  };
  saveSettings(settings);
  speaker.voice = settings.voice;
  speaker.speed = settings.rate;
  mic.wakeEnabled = settings.wake;
  if (settings.wake) void startMic();
  closeSettings();
});

// --- voice check: what loaded, how fast, and can it hear itself ----------------------------------
async function voiceCheck(): Promise<string> {
  const lines: string[] = [`crossOriginIsolated (multi-thread): ${self.crossOriginIsolated}`];
  const vs = speaker.stats;
  lines.push(
    speaker.state === "ready"
      ? `voice: ready · loaded in ${((vs.loadMs ?? 0) / 1000).toFixed(1)} s · threads: ${vs.threads}`
      : `voice: ${speaker.state}${vs.error ? ` (${vs.error})` : ""}`,
  );
  const ms = mic.stats;
  lines.push(
    mic.recognizerReady
      ? `ears: ready · loaded in ${((ms.loadMs ?? 0) / 1000).toFixed(1)} s`
      : `ears: ${earsReady ? "unavailable" : `loading ${earsPct}%`}${ms.error ? ` (${ms.error})` : ""}`,
  );
  if (speaker.state === "ready") {
    try {
      const a = await speaker.synthesize("A mutex lets one thread at a time use a shared resource.");
      lines.push(`one sentence took ${(a.genMs / 1000).toFixed(1)} s to speak (${(a.samples.length / a.rate).toFixed(1)} s of audio)`);
      if (mic.recognizerReady) {
        const n = Math.floor((a.samples.length * 16000) / a.rate);
        const pcm = new Float32Array(n);
        for (let i = 0; i < n; i++) pcm[i] = a.samples[Math.floor((i * a.rate) / 16000)] ?? 0;
        const t0 = performance.now();
        const heard = await mic.transcribe(pcm);
        lines.push(`heard itself in ${((performance.now() - t0) / 1000).toFixed(1)} s: “${heard}”`);
      }
    } catch (e) {
      lines.push(`voice test failed: ${(e as Error).message}`);
    }
  }
  lines.push(...speaker.log.slice(-6), ...mic.log.slice(-6));
  return lines.join("\n");
}
(window as unknown as Record<string, unknown>).__ars = {
  voiceCheck,
  state: () => ({ voice: speaker.state, ears: mic.recognizerReady, earsSettled: earsReady, voicePct, earsPct, voiceStats: speaker.stats, earStats: mic.stats }),
};
/** CI runs the installed app with ARS_SELFTEST=1: measure everything, print it, quit. */
async function selfTest(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  const t0 = performance.now();
  const lines: string[] = [];
  // How fast does this window get a big file from the app itself?
  try {
    const f0 = performance.now();
    const r = await fetch("/models/onnx-community/moonshine-base-ONNX/onnx/encoder_model_quantized.onnx");
    const n = (await r.arrayBuffer()).byteLength;
    const s = (performance.now() - f0) / 1000;
    lines.push(`fetch 20 MB model file: ${(n / 1e6).toFixed(1)} MB in ${s.toFixed(1)} s (${(n / 1e6 / s).toFixed(1)} MB/s), status ${r.status}`);
  } catch (e) {
    lines.push(`fetch model file failed: ${(e as Error).message}`);
  }
  while ((!voiceReady || !earsReady) && performance.now() - t0 < 150_000) await new Promise((r) => setTimeout(r, 1000));
  lines.push(`settled after ${((performance.now() - t0) / 1000).toFixed(1)} s: voice ${speaker.state}, ears ${mic.recognizerReady ? "ready" : "not ready"}`);
  lines.push(...speaker.log, ...mic.log);
  lines.push(await voiceCheck());
  lines.push("quitting by pressing ✕ on the orb…");
  await invoke("selftest_report", { text: lines.join("\n") });
  $("close").click();
}
void (async () => {
  if (!inApp()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  if (await invoke<boolean>("selftest_mode").catch(() => false)) void selfTest();
})();

$("voice-check").addEventListener("click", async () => {
  const out = $("check-out");
  out.hidden = false;
  out.textContent = "Checking…";
  out.textContent = await voiceCheck();
});

// --- start ------------------------------------------------------------------------------------
async function startMic(): Promise<void> {
  try {
    await mic.start();
  } catch (e) {
    show(`Microphone unavailable: ${(e as Error).message}. You can still type (right-click the orb).`, "", true);
  }
}

let voiceReady = false;
let earsReady = false;
let voicePct = 0;
let earsPct = 0;
function loadingNote(): void {
  if (orb.mode !== "loading" || !keySaved || !settingsForm.hidden) return;
  const parts = [voiceReady ? "voice ready" : `voice ${voicePct}%`, earsReady ? "ears ready" : `ears ${earsPct}%`];
  show("Warming up…", parts.join(" · ") + " · you can type meanwhile (right-click)");
}
function readyCheck(): void {
  if (voiceReady && earsReady && orb.mode === "loading") {
    setOrb("idle");
    if (keySaved) {
      show(settings.wake ? "Ready. Click me, or say “Hey ARS”." : "Ready. Click me to talk.");
      hideSoon(4000);
    }
  }
}
speaker.onState = (s, detail) => {
  if (s === "loading") {
    voicePct = Number.parseInt(detail ?? "0", 10) || voicePct;
    loadingNote();
    return;
  }
  voiceReady = true;
  if (s === "fallback") show(`The natural voice couldn't load (${detail}). Using the Windows voice for now.`, "", true);
  readyCheck();
};
mic.onAsrProgress = (pct) => {
  earsPct = pct;
  loadingNote();
};
mic.onAsrState = (ok, detail) => {
  earsReady = true;
  if (!ok) {
    show(`Local speech recognition couldn't start (${detail}). “Hey ARS” is off; clicking the orb uses Windows' recognizer if it can, or right-click to type.`, "", true);
    mic.wakeEnabled = false;
  }
  readyCheck();
};

void (async () => {
  setOrb("loading");
  speaker.load();
  mic.loadRecognizer();
  try {
    if (await migrateLegacyKey(localStorage, setApiKey)) {
      show("Moved your API key into Windows Credential Manager and removed it from app storage.");
    }
  } catch {
    /* not in the desktop app: nothing to migrate */
  }
  try {
    keySaved = await hasApiKey();
  } catch {
    keySaved = false;
  }
  if (!keySaved) openSettings("Welcome to ARS. Add your Anthropic API key to begin.");
  else loadingNote();
  if (settings.wake) void startMic();
})();
