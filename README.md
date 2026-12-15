# ARS

A live teacher and visual explainer. Talk to it, let it look at your screen, and it explains
out loud while it draws the idea (diagrams, animations, and boxes pointing at things on your screen).

**Status: v0.** Windows desktop app built with Tauri 2 + TypeScript. Claude is the brain.

## How it works

```
mic / typed question ─┐
screen capture (Rust) ─┴─> Claude (vision + forced `present` tool)
                              └─> steps: { say, svg, highlights }
                                    ├─> spoken aloud (step by step)
                                    └─> SVG animation + screenshot highlights shown in sync
```

- `src/claude.ts` – request building, system prompts (Teach / Ideas), the `present` tool schema.
- `src/sanitize.ts` – validates and cleans model output. SVG is also shown in a script-less sandboxed iframe.
- `src/player.ts` – plays a lesson: speech and visual per step, with pause / next / previous.
- `src/capture.ts`, `src-tauri/src/lib.rs` – native screen capture (`xcap`) and the global hotkey.
- `src/voice.ts` – v0 speech in/out using the webview's built-in engines.

## Run it

Needs Node 20+, Rust, and an Anthropic API key (entered in the app's ⚙ Settings).

```bash
npm install
npm test            # unit tests
npm run dev         # UI in a browser (screen share picker instead of native capture)
npx tauri dev       # the desktop app
npx tauri build     # Windows installer (NSIS)
```

CI builds the Windows installer on every push: **Actions → Build (Windows) → artifact**.

## Known v0 limits / next steps

- API key lives in the webview's local storage and the app calls the API directly. Move to the
  Windows Credential Manager and make calls from Rust.
- Speech recognition uses the webview's engine, which may not work in every WebView2 setup
  (typing always works). Plan: local Whisper/Parakeet for STT, a better TTS voice.
- Responses arrive whole, then play. Plan: stream steps so the first one speaks sooner.
- Not yet tested on a real Windows machine. The Rust side is verified by CI only.
- Planned: a transparent overlay for annotations drawn directly on the screen, memory, saved lessons.

## Security: no file or drive access

ARS has no file, shell or dialog plugins and no filesystem code, so it cannot read or write any drive.
It also blocks file drag-and-drop, blocks webview navigation to anything but its own UI (including
`file:///D:/…`), and its CSP only allows network calls to `api.anthropic.com`. Screen capture is the
primary display only. `npm run check:no-fs` enforces this in CI. Note this is a property of the app's code,
not an operating-system sandbox: for a hard guarantee, run it under a Windows account or sandbox without access to other drives.
