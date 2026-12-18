// Guard: ARS must have no way to read or write files, on any drive.
// Fails CI if someone adds a file/shell/dialog/opener plugin, widens permissions,
// uses filesystem or process APIs in Rust, re-enables file drag-and-drop, gives the
// webview network access, or lets frontend code handle the API key.
import { readFileSync, readdirSync } from "node:fs";

const problems = [];
const read = (p) => readFileSync(p, "utf8");

const cargo = read("src-tauri/Cargo.toml");
for (const bad of ["tauri-plugin-fs", "tauri-plugin-shell", "tauri-plugin-dialog", "tauri-plugin-opener", "tauri-plugin-process", "tauri-plugin-http"]) {
  if (cargo.includes(bad)) problems.push(`Cargo.toml depends on ${bad}`);
}
if (/features\s*=\s*\[[^\]]*protocol-asset/.test(cargo)) problems.push("Cargo.toml enables protocol-asset (serves local files)");

// core:default, plus dragging the frameless bar and board (no file, shell or network access).
const allowedPerms = new Set(["core:default", "core:window:allow-start-dragging", "core:window:allow-hide"]);
for (const f of readdirSync("src-tauri/capabilities")) {
  const cap = JSON.parse(read(`src-tauri/capabilities/${f}`));
  for (const p of cap.permissions ?? []) {
    const id = typeof p === "string" ? p : p.identifier;
    if (!allowedPerms.has(id)) problems.push(`capabilities/${f}: permission "${id}" is not on the allow-list`);
  }
}

const rust = readdirSync("src-tauri/src").filter((f) => f.endsWith(".rs"));
for (const f of rust) {
  const src = read(`src-tauri/src/${f}`).split("#[cfg(test)]")[0];
  // std::process::exit (to quit) is fine; starting other programs is not.
  for (const pat of [/std::fs/, /tokio::fs/, /\bFile::(open|create)/, /read_dir/, /std::process(?!::exit\b)/, /Command::new/, /tauri_plugin_(fs|shell|dialog|opener|process)/]) {
    if (pat.test(src)) problems.push(`src-tauri/src/${f} matches ${pat}`);
  }
}

const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
if (conf.app?.security?.assetProtocol?.enable) problems.push("assetProtocol is enabled");
for (const w of conf.app?.windows ?? []) {
  if (w.dragDropEnabled !== false) problems.push(`window "${w.title}" must set dragDropEnabled:false`);
}
// The webview itself gets no network access: all OpenAI calls go through Rust, which holds the key.
const csp = conf.app?.security?.csp ?? "";
const connect = (csp.match(/connect-src([^;]*)/)?.[1] ?? "").replace(/ipc:|http:\/\/ipc\.localhost/g, "");
if (!csp.includes("connect-src")) problems.push("CSP must set connect-src");
if (/(\*|file:|https?:|wss?:)/.test(connect)) problems.push("CSP connect-src must not allow any network host (calls go through Rust)");

// Rust may contact exactly one URL, and only from ask.rs.
const ALLOWED_URL = "https://api.openai.com/v1/responses";
for (const f of rust) {
  const src = read(`src-tauri/src/${f}`).split("#[cfg(test)]")[0];
  const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  for (const m of code.matchAll(/https?:\/\/[^"\s)]+/g)) {
    if (m[0] !== ALLOWED_URL) problems.push(`src-tauri/src/${f} contains URL ${m[0]} (only ${ALLOWED_URL} is allowed)`);
  }
  if (f !== "ask.rs" && /reqwest::/.test(code)) problems.push(`src-tauri/src/${f} uses reqwest (network code belongs in ask.rs only)`);
}

// The key must never be handled by frontend code.
for (const f of readdirSync("src")) {
  const src = read(`src/${f}`);
  if (/x-api-key|api\.anthropic\.com|api\.openai\.com|anthropic-dangerous-direct-browser-access|authorization.{0,30}bearer/i.test(src)) problems.push(`src/${f} handles the API key or calls the API directly`);
  if (/localStorage[^\n]*apiKey|apiKey[^\n]*localStorage/.test(src)) problems.push(`src/${f} stores the API key in web storage`);
}

const lib = read("src-tauri/src/lib.rs");
if (!lib.includes("on_navigation")) problems.push("lib.rs lost the navigation lock");

if (problems.length) {
  console.error("Filesystem-access guard FAILED:\n - " + problems.join("\n - "));
  process.exit(1);
}
console.log("Filesystem-access guard passed: no file, shell or drive access.");
