import { DEFAULT_MODEL } from "./claude";
import type { Settings } from "./types";

const KEY = "ars.settings.v1";

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      apiKey: typeof s.apiKey === "string" ? s.apiKey : "",
      model: typeof s.model === "string" && s.model ? s.model : DEFAULT_MODEL,
      rate: typeof s.rate === "number" ? s.rate : 1,
    };
  } catch {
    return { apiKey: "", model: DEFAULT_MODEL, rate: 1 };
  }
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}
