import css from "./style.css?inline";
import { BoxRouter, type Box, type BoxAction } from "../src/boxes";
import { parseLesson, sentenceMs, type Control, type Lesson } from "./lesson";
import { samples } from "./samples";

declare global { interface Window { __ARS_BOARD_HTML__: string } }
const style = document.createElement("style");
style.textContent = css;
document.head.append(style);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const source = $<HTMLTextAreaElement>("source"), sample = $<HTMLSelectElement>("sample");
const playBtn = $<HTMLButtonElement>("play"), stepBtn = $<HTMLButtonElement>("step"), allBtn = $<HTMLButtonElement>("all");
const restoreBtn = $<HTMLButtonElement>("restore"), speed = $<HTMLSelectElement>("speed");
const area = $("board-area"), tabs = $("tabs"), empty = $("empty"), caption = $("caption"), runtime = $("runtime"), progress = $<HTMLProgressElement>("progress");
const log = $("log");
let lesson: Lesson = parseLesson("");
let applied = "", index = 0, selected: Box = 1;
let router = new BoxRouter(), abort = new AbortController();
let running = false, pauseRequested = false, began = performance.now(), requestId = 0;
type Preview = { frame: HTMLIFrameElement; title: string; ready: Promise<void> };
const frames = new Map<Box, Preview>();
const aborted = () => new DOMException("Playback cancelled", "AbortError");

function receive(frame: HTMLIFrameElement, predicate: (data: Record<string, unknown>) => boolean, signal: AbortSignal, timeout = 24000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(aborted()); return; }
    const cleanup = () => { window.removeEventListener("message", onMessage); signal.removeEventListener("abort", onAbort); clearTimeout(timer); };
    const onAbort = () => { cleanup(); reject(aborted()); };
    const onMessage = (event: MessageEvent) => {
      if (event.source === frame.contentWindow && event.data?.source === "ars-board" && predicate(event.data)) {
        cleanup(); resolve(event.data);
      }
    };
    const timer = window.setTimeout(() => { cleanup(); reject(new Error("Board preview did not respond.")); }, timeout);
    window.addEventListener("message", onMessage);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function selectBox(box: Box): void {
  selected = box;
  for (const [n, p] of frames) p.frame.classList.toggle("inactive", n !== box);
  updateTabs();
}

function updateTabs(): void {
  tabs.replaceChildren();
  for (const [n, p] of [...frames].sort(([a], [b]) => a - b)) {
    const b = document.createElement("button");
    b.type = "button"; b.role = "tab"; b.setAttribute("aria-selected", String(n === selected));
    b.textContent = `Box ${n} · ${p.title}`; b.title = p.title;
    b.onclick = () => selectBox(n);
    tabs.append(b);
  }
  empty.hidden = frames.size > 0;
}

async function send(p: Preview, data: object, signal: AbortSignal): Promise<void> {
  await p.ready;
  if (signal.aborted) throw aborted();
  const id = ++requestId;
  const received = receive(p.frame, d => d.type === "result" && d.id === id, signal);
  p.frame.contentWindow!.postMessage({ source: "ars-playground", id, ...data }, "*");
  const result = await received;
  if (result.error) throw new Error(String(result.error));
}

async function openBox(action: BoxAction, signal: AbortSignal): Promise<Preview> {
  if (signal.aborted) throw aborted();
  let p = frames.get(action.box);
  if (!p) {
    const frame = document.createElement("iframe");
    frame.title = `ARS explanation box ${action.box}`;
    frame.setAttribute("sandbox", "allow-scripts");
    p = { frame, title: action.reset || "Explanation", ready: Promise.resolve() };
    // Listen before navigation; source identity is checked even though srcdoc has an opaque origin.
    p.ready = receive(frame, d => d.type === "ready", signal).then(() => {});
    frames.set(action.box, p);
    frame.srcdoc = window.__ARS_BOARD_HTML__;
    area.append(frame);
  }
  selectBox(action.box);
  if (action.reset !== undefined) {
    p.title = action.reset || "Explanation";
    updateTabs();
    await send(p, { type: "reset", title: p.title }, signal);
  } else await p.ready;
  return p;
}

function closeFrames(): void {
  for (const p of frames.values()) p.frame.remove();
  frames.clear(); selected = 1; updateTabs();
}

async function controls(actions: Control[], signal: AbortSignal): Promise<void> {
  for (const c of actions) {
    let a: BoxAction;
    switch (c.k) {
      case "title": closeFrames(); a = router.start(c.t); break;
      case "keep": a = router.keep(); break;
      case "zoom": a = router.zoom(c.t); break;
      case "back": a = router.back(); break;
      case "focus": a = router.focus(c.box) ?? router.keep(); break;
      case "page": a = router.page(c.t); break;
    }
    await openBox(a, signal);
  }
}

function validation(): Lesson {
  const result = parseLesson(source.value);
  const target = $("validation");
  target.textContent = `${result.valid} valid · ${result.rejected.length} rejected · ${result.steps.length} playback steps`;
  target.classList.toggle("bad", result.rejected.length > 0);
  const details = $("issues"), list = $("issue-list");
  details.hidden = !result.rejected.length && !result.warnings.length;
  list.replaceChildren();
  for (const issue of result.rejected) {
    const li = document.createElement("li"); li.textContent = `Line ${issue.line}: ${issue.text}`; list.append(li);
  }
  for (const warning of result.warnings) {
    const li = document.createElement("li"); li.textContent = warning; list.append(li);
  }
  return result;
}

function addLog(message: string): void {
  if (log.firstElementChild?.classList.contains("muted")) log.replaceChildren();
  const item = document.createElement("li"), time = document.createElement("time"), text = document.createElement("span");
  time.textContent = `+${((performance.now() - began) / 1000).toFixed(1)}s`;
  text.textContent = message; item.append(time, text); log.append(item); log.scrollTop = log.scrollHeight;
}
function updateControls(): void {
  playBtn.textContent = running ? (pauseRequested ? "Pausing…" : "Ⅱ Pause") : index >= lesson.steps.length && lesson.steps.length && applied === source.value ? "↻ Replay" : "▶ Play";
  playBtn.disabled = running && pauseRequested;
  stepBtn.disabled = running || (applied === source.value && index >= lesson.steps.length);
  allBtn.disabled = running;
  sample.disabled = running; restoreBtn.disabled = running; source.readOnly = running;
  progress.max = Math.max(1, lesson.steps.length); progress.value = index;
  $("position").textContent = `${index} / ${lesson.steps.length}`;
}
function prepare(): void {
  abort.abort(); abort = new AbortController(); running = false; pauseRequested = false;
  closeFrames(); router = new BoxRouter(); applied = source.value; lesson = validation(); index = 0;
  began = performance.now(); log.replaceChildren();
  const placeholder = document.createElement("li"); placeholder.className = "muted"; placeholder.textContent = "Playback activity will appear here."; log.append(placeholder);
  caption.textContent = "Press Play to follow the lesson sentence by sentence.";
  runtime.textContent = "Ready"; runtime.classList.remove("error");
  updateControls();
}
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(aborted()); return; }
    const onAbort = () => { clearTimeout(timer); reject(aborted()); };
    const timer = window.setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, Math.max(0, ms));
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function run(mode: "play" | "step" | "all"): Promise<void> {
  if (running) return;
  if (applied !== source.value || (index >= lesson.steps.length && mode !== "step") || mode === "all") prepare();
  if (!lesson.steps.length) { runtime.textContent = "No valid lesson commands to play"; return; }
  running = true; pauseRequested = false;
  const signal = abort.signal; updateControls();
  runtime.classList.remove("error");
  try {
    while (index < lesson.steps.length) {
      const step = lesson.steps[index];
      await controls(step.controls, signal);
      const board = frames.get(router.current) ?? await openBox(router.keep(), signal);
      if (signal.aborted) throw aborted();
      selectBox(router.current);
      caption.textContent = step.caption || "Drawing without narration.";
      runtime.textContent = `Rendering step ${index + 1}`;
      const ms = mode === "all" ? 0 : sentenceMs(step.caption) / Number(speed.value);
      const start = performance.now();
      if (step.draws.length) await send(board, { type: "draw", lines: step.draws, ms }, signal);
      if (mode !== "all") await delay(ms - (performance.now() - start), signal);
      if (signal.aborted) throw aborted();
      index++;
      addLog(`Box ${router.current} · ${step.draws.length} draw command(s) · ${step.caption || "scene change"}`);
      updateControls();
      if (mode === "step" || pauseRequested) break;
    }
    runtime.textContent = index >= lesson.steps.length ? `Complete · ${((performance.now() - began) / 1000).toFixed(1)} s` : "Paused between sentences";
  } catch (error) {
    if (signal.aborted) return;
    runtime.textContent = String(error); runtime.classList.add("error");
    addLog(String(error));
  } finally {
    if (!signal.aborted) { running = false; pauseRequested = false; updateControls(); }
  }
}

function loadSample(preview = true): void {
  const s = samples[Number(sample.value)];
  source.value = s.source; $("sample-detail").textContent = s.description;
  prepare(); if (preview) void run("all");
}
samples.forEach((s, i) => { const option = document.createElement("option"); option.value = String(i); option.textContent = s.name; sample.append(option); });
sample.onchange = () => loadSample();
restoreBtn.onclick = () => loadSample();
source.oninput = () => {
  validation();
  if (applied !== source.value) { runtime.textContent = "Edited · play to apply"; runtime.classList.remove("error"); }
  updateControls();
};
playBtn.onclick = () => {
  if (running) { pauseRequested = true; updateControls(); }
  else void run("play");
};
stepBtn.onclick = () => void run("step");
allBtn.onclick = () => void run("all");
$("reset").onclick = prepare;
sample.value = String(samples.findIndex(s => s.name === "Four-stroke engine"));
loadSample();
