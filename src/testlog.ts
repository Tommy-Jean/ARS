// Test logs (Tommy, 2026-12-19): "record logs of each attempt, with times, the visual result and
// the crash code, so when I test it I don't have to explain what was wrong".
// Every window (orb and boards) writes here; Rust appends it to <home>/ARS-logs/<run>/log.txt.
// Lines are buffered and sent in batches (a crash loses at most the last ~0.3 s).
// Switch off in Settings ("Test logs"). Nothing here leaves the computer.
import { inApp } from "./bridge";

const KEY = "ars.testlogs";
export const testLogsOn = (): boolean => {
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
};
export const setTestLogs = (on: boolean): void => {
  try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* storage full */ }
};

let who = "orb";
let buffer: string[] = [];
let timer = 0;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
function clock(d = new Date()): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function flush(): void {
  timer = 0;
  if (!buffer.length || !inApp()) { buffer = []; return; }
  const text = buffer.join("");
  buffer = [];
  void invoke("log_write", { text }).catch(() => {});
}

/** One line: time, which window, what kind of event, the message. Extra text goes indented below. */
export function tlog(kind: string, msg: string, extra?: string): void {
  if (!testLogsOn()) return;
  let line = `${clock()} [${who}] ${kind.padEnd(10)} ${msg.replace(/\s*\n\s*/g, " ⏎ ")}\n`;
  if (extra) line += extra.split("\n").map((l) => `      | ${l}`).join("\n") + "\n";
  buffer.push(line);
  if (buffer.length > 200) flush();
  else if (!timer) timer = window.setTimeout(flush, 300);
}

/** Write now (before something that might crash, e.g. building a big 3D model). */
export function tlogNow(kind: string, msg: string, extra?: string): void {
  tlog(kind, msg, extra);
  if (timer) clearTimeout(timer);
  flush();
}

/** A window's picture (PNG data URL). Resolves to the file name in the log folder. */
export async function tlogImage(label: string, dataUrl: string): Promise<string | null> {
  if (!testLogsOn() || !inApp()) return null;
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  try { return await invoke<string>("log_image", { label, png: b64 }); } catch { return null; }
}

/** Errors in this window go to the log too (with their stack). */
export function initTestLog(name: string): void {
  who = name;
  window.addEventListener("error", (e) => {
    const err = e.error as Error | undefined;
    tlogNow("ERROR", `${e.message} (${e.filename?.split("/").pop()}:${e.lineno}:${e.colno})`, err?.stack);
  });
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason as Error | undefined;
    tlogNow("ERROR", `unhandled: ${r?.message ?? String(e.reason)}`, r?.stack);
  });
  window.addEventListener("pagehide", flush);
}

/** The orb starts this run's folder. Resolves to its path. */
export async function startTestLog(): Promise<string | null> {
  if (!testLogsOn() || !inApp()) return null;
  const d = new Date();
  const name = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  try {
    return await invoke<string>("log_start", { name, tzMin: -d.getTimezoneOffset() });
  } catch (e) {
    console.warn("ARS test log unavailable", e);
    return null;
  }
}

export const openLogsFolder = () => invoke<void>("open_logs");

/** Seconds with one decimal, for timings. */
export const secs = (ms: number | null | undefined): string => (ms == null ? "—" : `${(ms / 1000).toFixed(2)}s`);
