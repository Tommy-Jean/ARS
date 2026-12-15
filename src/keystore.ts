// Bridge to the Rust side, which holds the API key in Windows Credential Manager.
// The key is write-only from here: it can be saved or removed, never read back.

const NEEDS_APP =
  "The API key is kept by the ARS desktop app (Windows Credential Manager). Run it with `npx tauri dev` or the installed app.";

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!("__TAURI_INTERNALS__" in window)) throw new Error(NEEDS_APP);
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    // Tauri rejects with plain strings; callers expect Errors.
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export const hasApiKey = () => call<boolean>("has_api_key");
export const setApiKey = (key: string) => call<void>("set_api_key", { key });
export const clearApiKey = () => call<void>("clear_api_key");
/** Send a Messages API request body to Claude; Rust adds the key. Returns the raw response JSON. */
export const askClaude = (body: unknown) => call<string>("ask_claude", { body });
