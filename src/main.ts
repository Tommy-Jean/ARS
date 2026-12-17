// The overlay bar: always on top, always ready. Ask by typing or talking; the answer
// is spoken here and drawn live on the board window.
import { emitTo, listen as onEvent } from "@tauri-apps/api/event";
import {
  askStream, clearApiKey, hasApiKey, inApp, quitApp, setApiKey, setBarHeight,
  showBoard, startWatch, stopWatch,
} from "./bridge";
import { buildRequest, DEEPER_PROMPT, type Turn } from "./prompt";
import { runAnswer } from "./session";
import { loadSettings, migrateLegacyKey, saveSettings } from "./settings";
import type { Mode } from "./types";
import { listen, say, speaking, stopSpeaking, sttSupported } from "./voice";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = $("root");
const orb = $("orb");
const askInput = $<HTMLInputElement>("ask");
const micBtn = $<HTMLButtonElement>("mic");
const eyeBtn = $<HTMLButtonElement>("eye");
const deeperBtn = $<HTMLButtonElement>("deeper");
const card = $("card");
const caption = $("caption");
const statusEl = $("status");
const settingsForm = $<HTMLFormElement>("settings");

let settings = loadSettings();
let history: Turn[] = [];
let watching = false;
let keySaved = false;
let inflight: AbortController | null = null;
let gen = 0;
let hideTimer = 0;
let canGoDeeper = false;

// --- small helpers -------------------------------------------------------------
type OrbState = "idle" | "listening" | "thinking" | "speaking" | "error";
const setOrb = (s: OrbState) => (orb.className = `orb ${s}`);

const board = (event: string, payload?: unknown) =>
  inApp() ? emitTo("board", event, payload).catch(() => {}) : Promise.resolve();

function showCard(text: string, status = "", error = false): void {
  clearTimeout(hideTimer);
  caption.textContent = text;
  statusEl.textContent = status;
  card.classList.toggle("err", error);
  card.hidden = false;
}
function hideCardSoon(ms = 7000): void {
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    if (!speaking() && !inflight) card.hidden = true;
  }, ms);
}

// The window is exactly as tall as what's showing, so it never blocks clicks below it.
if (inApp()) {
  new ResizeObserver(() => void setBarHeight(Math.ceil(root.getBoundingClientRect().height)).catch(() => {})).observe(root);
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
    showCard(`Couldn't start watching the screen: ${(e as Error).message}`, "", true);
  }
}

function setDeeper(available: boolean, running = false): void {
  canGoDeeper = available;
  deeperBtn.hidden = !available && !running;
  deeperBtn.disabled = running;
  deeperBtn.textContent = running ? "✦ Thinking…" : "✦ Deeper";
  void board("board:deep", { available, running });
}

// --- asking ----------------------------------------------------------------------
function cancel(): void {
  gen++;
  inflight?.abort();
  inflight = null;
  stopSpeaking();
}

async function ask(question: string, deep = false): Promise<void> {
  question = question.trim();
  if (!question) return;
  if (!keySaved) {
    openSettings("Add your Anthropic API key to start.");
    return;
  }
  cancel();
  const my = gen;
  const ctl = new AbortController();
  inflight = ctl;
  askInput.value = "";
  setDeeper(false, deep);
  setOrb("thinking");
  showCard(deep ? "Thinking it through…" : "…", deep ? `${settings.deepModel}` : watching ? "looking at your screen" : "");

  if (!deep) {
    void showBoard().catch(() => {});
    await board("board:reset", { title: "" });
  }
  await board("board:status", { text: deep ? "thinking deeper…" : "thinking…", kind: "thinking" });

  const body = buildRequest({ question, history, settings, deep });
  let spokeAny = false;
  try {
    const res = await runAnswer({
      body,
      frames: watching,
      stream: askStream,
      signal: ctl.signal,
      onThinking: () => my === gen && void board("board:status", { text: "thinking…", kind: "thinking" }),
      onCmd: (cmd) => {
        if (my !== gen) return;
        if (cmd.k === "title") void board("board:title", cmd.t);
        else if (cmd.k === "say") {
          if (!spokeAny) {
            spokeAny = true;
            void board("board:status", { text: "explaining", kind: "live" });
          }
          say(
            cmd.t,
            settings.rate,
            () => {
              if (my !== gen) return;
              setOrb("speaking");
              showCard(cmd.t, deep ? "going deeper" : "");
            },
            () => {
              if (my === gen && !speaking()) {
                setOrb("idle");
                hideCardSoon();
              }
            },
          );
        } else void board("board:cmd", cmd);
      },
    });
    if (my !== gen) return;
    history.push({ role: "user", text: question }, { role: "assistant", text: res.raw });
    history = history.slice(-12);
    const first = res.firstMs !== null ? `${(res.firstMs / 1000).toFixed(1)}s to first stroke` : "";
    void board("board:status", { text: first, kind: "done" });
    statusEl.textContent = first;
    setDeeper(true);
    if (!speaking()) {
      setOrb("idle");
      hideCardSoon();
    }
  } catch (e) {
    if (my !== gen || (e as Error).name === "AbortError") return;
    setOrb("error");
    showCard((e as Error).message, "", true);
    void board("board:status", { text: "error", kind: "error" });
    setDeeper(canGoDeeper && history.length > 0);
  } finally {
    if (inflight === ctl) inflight = null;
  }
}

function goDeeper(): void {
  if (!history.length) return;
  void ask(DEEPER_PROMPT, true);
}

// --- talking ----------------------------------------------------------------------
let listening: ReturnType<typeof listen> | null = null;

async function toggleMic(): Promise<void> {
  if (listening) {
    listening.stop();
    return;
  }
  cancel();
  // Watching starts the moment you press the mic, so ARS sees what you're about to ask about.
  await ensureWatching();
  if (!sttSupported()) {
    showCard("Speech recognition isn't available in this window. Type your question instead; I'm watching your screen.", "", true);
    askInput.focus();
    return;
  }
  try {
    micBtn.classList.add("live");
    setOrb("listening");
    showCard("Listening…", "watching your screen");
    listening = listen((t) => {
      askInput.value = t;
      caption.textContent = t;
    });
    const text = await listening.done;
    listening = null;
    micBtn.classList.remove("live");
    if (text.trim()) await ask(text);
    else {
      setOrb("idle");
      card.hidden = true;
    }
  } catch (e) {
    listening = null;
    micBtn.classList.remove("live");
    setOrb("error");
    showCard((e as Error).message, "", true);
  }
}

// --- wiring ------------------------------------------------------------------------
$("ask-form").addEventListener("submit", (e) => {
  e.preventDefault();
  void ask(askInput.value);
});
micBtn.addEventListener("click", () => void toggleMic());
eyeBtn.addEventListener("click", async () => {
  if (watching) {
    await stopWatch().catch(() => {});
    setWatching(false);
  } else await ensureWatching();
});
deeperBtn.addEventListener("click", goDeeper);
$("close").addEventListener("click", () => void quitApp());

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!settingsForm.hidden) closeSettings();
    else {
      listening?.cancel();
      cancel();
      setOrb("idle");
      card.hidden = true;
    }
  }
});

if (inApp()) {
  void onEvent("ars-hotkey", () => void toggleMic());
  void onEvent("ars:deeper", goDeeper);
  void onEvent("ars:cancel", () => {
    cancel();
    setOrb("idle");
  });
  void onEvent<string>("ars-watch", (e) => {
    setWatching(false);
    showCard(e.payload, "", true);
  });
}

// --- settings ------------------------------------------------------------------------
const keyInput = $<HTMLInputElement>("api-key");
const keyStatus = $("key-status");
const removeKeyBtn = $<HTMLButtonElement>("remove-key");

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
  renderKeyState();
  if (message) keyStatus.textContent = message;
  card.hidden = true;
  settingsForm.hidden = false;
  keyInput.focus();
}
function closeSettings(): void {
  keyInput.value = "";
  settingsForm.hidden = true;
}

$("settings-btn").addEventListener("click", () => (settingsForm.hidden ? openSettings() : closeSettings()));
$("cancel-settings").addEventListener("click", closeSettings);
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
  };
  saveSettings(settings);
  closeSettings();
});

// --- start ------------------------------------------------------------------------------
void (async () => {
  try {
    if (await migrateLegacyKey(localStorage, setApiKey)) {
      showCard("Moved your API key into Windows Credential Manager and removed it from app storage.");
      hideCardSoon(5000);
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
})();
