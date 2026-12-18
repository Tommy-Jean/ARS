// Guard: ARS must have no way to write files, and no way to read them except the
// folders Tommy shares in Settings (read-only, folders.rs). It starts no programs
// except the default browser for a web page (browser.rs).
// Fails CI if someone adds a file/shell/dialog/opener plugin, widens permissions,
// uses filesystem or process APIs anywhere else in Rust, adds any write API, re-enables
// file drag-and-drop, gives the webview network access, or lets frontend code handle a key.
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
const FS_READ = [/std::fs/, /tokio::fs/, /\bFile::open/, /read_dir/];
for (const f of rust) {
  const src = read(`src-tauri/src/${f}`).split("#[cfg(test)]")[0];
  // Reading is allowed only in folders.rs (shared folders, read-only).
  if (f !== "folders.rs") for (const pat of FS_READ) if (pat.test(src)) problems.push(`src-tauri/src/${f} matches ${pat} (file access belongs in folders.rs only)`);
  // Writing, renaming or deleting files is never allowed, anywhere.
  for (const pat of [/\bFile::create/, /OpenOptions/, /fs::write/, /create_dir/, /remove_(file|dir)/, /fs::rename/, /fs::copy/, /set_permissions/, /fs::(hard_link|soft_link)|::fs::symlink/]) {
    if (pat.test(src)) problems.push(`src-tauri/src/${f} matches ${pat} (ARS never writes files)`);
  }
  // Starting another program is allowed only in browser.rs (the default browser).
  // std::process::exit (to quit) is fine everywhere.
  if (f !== "browser.rs") for (const pat of [/std::process(?!::exit\b)/, /Command::new/]) if (pat.test(src)) problems.push(`src-tauri/src/${f} matches ${pat}`);
  if (/tauri_plugin_(fs|shell|dialog|opener|process)/.test(src)) problems.push(`src-tauri/src/${f} uses a forbidden Tauri plugin`);
}
{
  const b = read("src-tauri/src/browser.rs").split("#[cfg(test)]")[0];
  const launches = [...b.matchAll(/Command::new\(([^)]*)\)/g)].map((m) => m[1].trim());
  for (const l of launches) if (l !== '"explorer.exe"' && l !== '"xdg-open"') problems.push(`browser.rs starts ${l} (only the default browser: explorer.exe on Windows, xdg-open on Linux)`);
  if (!/check_url\(raw\)\?/.test(b)) problems.push("browser.rs must check the address before opening it");
}

const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
if (conf.app?.security?.assetProtocol?.enable) problems.push("assetProtocol is enabled");
for (const w of conf.app?.windows ?? []) {
  if (w.dragDropEnabled !== false) problems.push(`window "${w.title}" must set dragDropEnabled:false`);
}
// The webview itself gets no network access: all AI calls go through Rust, which holds the keys.
const csp = conf.app?.security?.csp ?? "";
const connect = (csp.match(/connect-src([^;]*)/)?.[1] ?? "").replace(/ipc:|http:\/\/ipc\.localhost/g, "");
if (!csp.includes("connect-src")) problems.push("CSP must set connect-src");
if (/(\*|file:|https?:|wss?:)/.test(connect)) problems.push("CSP connect-src must not allow any network host (calls go through Rust)");

// Rust may contact exactly two URLs (Claude and OpenAI), and only from ask.rs.
const ALLOWED_URLS = ["https://api.anthropic.com/v1/messages", "https://api.openai.com/v1/responses"];
for (const f of rust) {
  const src = read(`src-tauri/src/${f}`).split("#[cfg(test)]")[0];
  const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  for (const m of code.matchAll(/https?:\/\/[^"\s)]+/g)) {
    if (!ALLOWED_URLS.includes(m[0]) || f !== "ask.rs") problems.push(`src-tauri/src/${f} contains URL ${m[0]} (only the two API URLs, in ask.rs)`);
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
console.log("Security guard passed: no file writes, reads only in shared folders, no programs but the browser, two API URLs.");
