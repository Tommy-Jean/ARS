// Calls into the Rust side. The API key is write-only from here, and screen frames
// never come back to the webview: Rust attaches them to the request itself.
import type { ScreenMark } from "./protocol";
import type { StreamEvent, StreamFn } from "./session";

const NEEDS_APP =
  "This part of ARS runs in the desktop app. Start it with `npx tauri dev` or the installed app.";

export const inApp = () => "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inApp()) throw new Error(NEEDS_APP);
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    // Tauri rejects with plain strings; callers expect Errors.
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export type ProviderId = "anthropic" | "openai";
/** Which provider (and key) a model ID uses: claude-… → Anthropic, gpt-… → OpenAI. */
export const providerOf = (model: string): ProviderId => (/^gpt-/i.test(model) ? "openai" : "anthropic");
export const PROVIDER_NAME: Record<ProviderId, string> = { anthropic: "Claude", openai: "OpenAI" };

export const hasApiKey = (provider: ProviderId) => call<boolean>("has_api_key", { provider });
export const setApiKey = (provider: ProviderId, key: string) => call<void>("set_api_key", { provider, key });
export const clearApiKey = (provider: ProviderId) => call<void>("clear_api_key", { provider });

/** Shared folders (read-only). Adding one always goes through the Windows folder picker. */
export const foldersList = () => call<string[]>("folders_list");
export const folderAdd = () => call<string[]>("folder_add");
export const folderRemove = (path: string) => call<string[]>("folder_remove", { path });
export const folderList = (path: string) => call<string>("folder_list", { path });
export const folderRead = (path: string) => call<string>("folder_read", { path });
/** Computer freedom (off unless switched on in Settings): Rust checks every path. */
export const setComputerFreedom = (on: boolean) => call<void>("set_computer_freedom", { on });
export const computerList = (path: string) => call<string>("computer_list", { path });
export const computerRead = (path: string) => call<string>("computer_read", { path });
export const computerCreate = (path: string, text: string) => call<string>("computer_create", { path, text });
export const computerMkdir = (path: string) => call<string>("computer_mkdir", { path });
/** Only after Tommy clicked Allow. */
export const computerChange = (path: string, text: string, append: boolean) => call<string>("computer_change", { path, text, append });
/** Only after Tommy clicked Allow. Moves to the Trash / Recycle Bin. */
export const computerDelete = (path: string) => call<string>("computer_delete", { path });
/** Open a web page in the default browser. */
export const openUrl = (url: string) => call<void>("open_url", { url });

export const startWatch = () => call<void>("start_watch");
export const stopWatch = () => call<void>("stop_watch");
export const showScreenMarks = (marks: ScreenMark[]) => call<void>("show_screen_marks", { marks });
export const clearScreenMarks = () => call<void>("clear_screen_marks");

export const showBoard = () => call<void>("show_board");
/** Show explanation box 1, 2 or 3; resolves to its window label. */
export const openBoard = (n: 1 | 2 | 3) => call<string>("open_board", { n });
export const hideBoard = () => call<void>("hide_board");
export const hideExtraBoards = () => call<void>("hide_extra_boards");
export const setBarSize = (width: number, height: number) => call<void>("set_bar_size", { width, height });
export const quitApp = () => call<void>("quit_app");

function abortError(): Error {
  return new DOMException("The request was cancelled.", "AbortError");
}

/** Stream an answer. Rust adds the key (and the screen frames when `frames` is true). */
export const askStream: StreamFn = async (body, frames, on, signal) => {
  if (signal?.aborted) throw abortError();
  const { Channel } = await import("@tauri-apps/api/core");
  const channel = new Channel<StreamEvent>();
  let stopped = false;
  channel.onmessage = (e) => {
    if (!stopped) on(e);
  };
  const run = call<void>("ask_stream", { body, frames, onEvent: channel });
  if (!signal) return run;
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      stopped = true;
      void call("cancel_ask").catch(() => {});
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    run.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
};
