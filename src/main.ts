import { ask, type Turn } from "./claude";
import { captureScreen, type Shot } from "./capture";
import { Player } from "./player";
import { clearApiKey, hasApiKey, setApiKey } from "./keystore";
import { loadSettings, migrateLegacyKey, saveSettings } from "./settings";
import type { Mode, Step } from "./types";
import { listen, sttSupported, stopSpeaking } from "./voice";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const log = $("log");
const askInput = $<HTMLInputElement>("ask");
const micBtn = $<HTMLButtonElement>("mic");
const sendBtn = $<HTMLButtonElement>("send");
const modeSel = $<HTMLSelectElement>("mode");
const useScreen = $<HTMLInputElement>("use-screen");
const empty = $("empty");
const lessonEl = $("lesson");
const titleEl = $("lesson-title");
const countEl = $("step-count");
const captionEl = $("caption");
const visual = $<HTMLIFrameElement>("visual");
const shotPane = $("shot-pane");
const shotImg = $<HTMLImageElement>("shot");
const shotOverlay = $("shot-overlay");
const dialog = $<HTMLDialogElement>("settings");

let settings = loadSettings();
let history: Turn[] = [];
let lastShot: Shot | undefined;
let busy = false;
let inflight: AbortController | null = null;

function addLog(kind: "you" | "ars" | "err" | "sys", text: string): void {
  const el = document.createElement("div");
  el.className = `msg ${kind}`;
  el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const FRAME_CSS =
  "<style>html,body{margin:0;height:100%;background:#0b0e14;overflow:hidden}svg{width:100%;height:100%;display:block}</style>";

const player = new Player({
  showStep(step: Step, index: number, total: number) {
    empty.hidden = true;
    lessonEl.hidden = false;
    countEl.textContent = `${index + 1} / ${total}`;
    captionEl.textContent = step.say;
    // Re-setting srcdoc restarts the SVG animations for every step.
    visual.srcdoc = step.svg
      ? `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="dark">${FRAME_CSS}${step.svg}`
      : `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="dark">${FRAME_CSS}<div style="color:#8b93a7;font:18px sans-serif;padding:24px">${esc("No diagram for this step.")}</div>`;
    shotOverlay.replaceChildren();
    if (lastShot) {
      for (const h of step.highlights ?? []) {
        const box = document.createElement("div");
        box.className = "hl";
        box.style.cssText = `left:${h.x * 100}%;top:${h.y * 100}%;width:${h.w * 100}%;height:${h.h * 100}%`;
        if (h.label) {
          const tag = document.createElement("span");
          tag.textContent = h.label;
          box.appendChild(tag);
        }
        shotOverlay.appendChild(box);
      }
    }
  },
});
player.rate = settings.rate;

function setBusy(b: boolean): void {
  busy = b;
  sendBtn.disabled = b;
  sendBtn.textContent = b ? "Thinking…" : "Ask";
}

async function submit(question: string): Promise<void> {
  question = question.trim();
  if (!question || busy) return;
  player.stop();
  addLog("you", question);
  askInput.value = "";
  setBusy(true);
  inflight = new AbortController();
  try {
    lastShot = undefined;
    if (useScreen.checked) {
      try {
        lastShot = await captureScreen();
      } catch (e) {
        addLog("sys", `Couldn't capture the screen (${(e as Error).message}); answering without it.`);
      }
    }
    if (lastShot) {
      shotImg.src = `data:${lastShot.mediaType};base64,${lastShot.data}`;
      shotPane.hidden = false;
    } else {
      shotPane.hidden = true;
    }
    const lesson = await ask({
      question,
      mode: modeSel.value as Mode,
      history,
      screenshot: lastShot,
      settings,
      signal: inflight.signal,
    });
    history.push({ role: "user", text: question });
    history.push({ role: "assistant", text: lesson.steps.map((s) => s.say).join(" ") });
    titleEl.textContent = lesson.title;
    addLog("ars", lesson.title);
    player.load(lesson);
  } catch (e) {
    if ((e as Error).name !== "AbortError") addLog("err", (e as Error).message);
  } finally {
    setBusy(false);
    inflight = null;
  }
}

// --- input wiring -----------------------------------------------------------
$("ask-form").addEventListener("submit", (e) => {
  e.preventDefault();
  void submit(askInput.value);
});

let listening: ReturnType<typeof listen> | null = null;

async function toggleMic(): Promise<void> {
  if (listening) {
    listening.stop();
    return;
  }
  if (!sttSupported()) {
    addLog("sys", "Speech recognition isn't available in this window. Type your question instead.");
    askInput.focus();
    return;
  }
  stopSpeaking();
  player.stop();
  try {
    micBtn.classList.add("live");
    listening = listen((t) => (askInput.value = t));
    const text = await listening.done;
    listening = null;
    micBtn.classList.remove("live");
    if (text.trim()) await submit(text);
  } catch (e) {
    listening = null;
    micBtn.classList.remove("live");
    addLog("err", (e as Error).message);
  }
}
micBtn.addEventListener("click", () => void toggleMic());

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    inflight?.abort();
    listening?.stop();
    player.stop();
  } else if (e.ctrlKey && e.altKey && e.code === "Space") {
    e.preventDefault();
    void toggleMic();
  }
});

// Global hotkey from the desktop shell (works when ARS isn't focused).
if ("__TAURI_INTERNALS__" in window) {
  void import("@tauri-apps/api/event").then(({ listen: onEvent }) =>
    onEvent("ars-hotkey", () => void toggleMic()),
  );
}

$("prev").addEventListener("click", () => player.prev());
$("next").addEventListener("click", () => player.next());
$("play").addEventListener("click", () => player.togglePause());

// --- settings ---------------------------------------------------------------
const keyInput = $<HTMLInputElement>("api-key");
const keyStatus = $("key-status");
const removeKeyBtn = $<HTMLButtonElement>("remove-key");
let keySaved = false;

function renderKeyState(): void {
  keyStatus.textContent = keySaved
    ? "A key is saved in Windows Credential Manager. Type a new one to replace it."
    : "No key saved yet.";
  keyInput.placeholder = keySaved ? "saved - type to replace" : "sk-ant-…";
  removeKeyBtn.hidden = !keySaved;
}

async function refreshKeyState(): Promise<void> {
  try {
    keySaved = await hasApiKey();
  } catch {
    keySaved = false;
  }
  renderKeyState();
}

$("settings-btn").addEventListener("click", () => {
  keyInput.value = ""; // the key is never shown or read back
  $<HTMLInputElement>("model").value = settings.model;
  $<HTMLInputElement>("rate").value = String(settings.rate);
  renderKeyState();
  dialog.showModal();
});
dialog.addEventListener("close", () => (keyInput.value = ""));

removeKeyBtn.addEventListener("click", async () => {
  try {
    await clearApiKey();
    keySaved = false;
    renderKeyState();
  } catch (e) {
    keyStatus.textContent = (e as Error).message;
  }
});

$("save-settings").addEventListener("click", async (e) => {
  e.preventDefault(); // stay open until the key is saved, so errors can be shown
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
    model: $<HTMLInputElement>("model").value.trim() || settings.model,
    rate: Number($<HTMLInputElement>("rate").value) || 1,
  };
  saveSettings(settings);
  player.rate = settings.rate;
  dialog.close();
});

void (async () => {
  try {
    if (await migrateLegacyKey(localStorage, setApiKey)) {
      addLog("sys", "Moved your API key into Windows Credential Manager and removed it from app storage.");
    }
  } catch {
    /* not running in the desktop app: nothing to migrate */
  }
  await refreshKeyState();
  addLog(
    "sys",
    keySaved
      ? "Ready. Ask me something."
      : "Welcome to ARS. Click ⚙ and add your Anthropic API key to begin.",
  );
})();
