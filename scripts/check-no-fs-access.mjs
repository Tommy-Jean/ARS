// Guard: ARS must have no way to read or write files, on any drive.
// Fails CI if someone adds a file/shell/dialog/opener plugin, widens permissions,
// uses filesystem or process APIs in Rust, or re-enables file drag-and-drop.
import { readFileSync, readdirSync } from "node:fs";

const problems = [];
const read = (p) => readFileSync(p, "utf8");

const cargo = read("src-tauri/Cargo.toml");
for (const bad of ["tauri-plugin-fs", "tauri-plugin-shell", "tauri-plugin-dialog", "tauri-plugin-opener", "tauri-plugin-process", "tauri-plugin-http"]) {
  if (cargo.includes(bad)) problems.push(`Cargo.toml depends on ${bad}`);
}
if (/features\s*=\s*\[[^\]]*protocol-asset/.test(cargo)) problems.push("Cargo.toml enables protocol-asset (serves local files)");

const allowedPerms = new Set(["core:default"]);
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
  for (const pat of [/std::fs/, /tokio::fs/, /\bFile::(open|create)/, /read_dir/, /std::process/, /Command::new/, /tauri_plugin_(fs|shell|dialog|opener|process)/]) {
    if (pat.test(src)) problems.push(`src-tauri/src/${f} matches ${pat}`);
  }
}

const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
if (conf.app?.security?.assetProtocol?.enable) problems.push("assetProtocol is enabled");
for (const w of conf.app?.windows ?? []) {
  if (w.dragDropEnabled !== false) problems.push(`window "${w.title}" must set dragDropEnabled:false`);
}
if (!/connect-src[^;]*https:\/\/api\.anthropic\.com/.test(conf.app?.security?.csp ?? "")) problems.push("CSP connect-src must allow only the Anthropic API");
if (/connect-src[^;]*(\*|file:)/.test(conf.app?.security?.csp ?? "")) problems.push("CSP connect-src is too broad");

const lib = read("src-tauri/src/lib.rs");
if (!lib.includes("on_navigation")) problems.push("lib.rs lost the navigation lock");

if (problems.length) {
  console.error("Filesystem-access guard FAILED:\n - " + problems.join("\n - "));
  process.exit(1);
}
console.log("Filesystem-access guard passed: no file, shell or drive access.");
