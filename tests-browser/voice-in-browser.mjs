// Loads the built app in Chromium (the engine behind WebView2) with the real voice and speech
// models, and reports what loaded, how long it took, and whether it can hear itself.
// Usage: npm run build && node tests-browser/voice-in-browser.mjs   (CI runs it after `npm run models`)
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const PORT = 4174;
const LIMIT_S = Number(process.env.VOICE_LIMIT_S ?? 240);
const expectReady = process.env.EXPECT_MODELS !== "0";

const MOCK = `
  window.__listeners = {}; let __id = 1;
  window.__TAURI_INTERNALS__ = {
    transformCallback(cb) { const id = __id++; window['_cb' + id] = cb; return id; },
    unregisterCallback() {},
    async invoke(cmd, args) {
      if (cmd === 'has_api_key') return true;
      return null;
    },
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
  };`;

const srv = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], { stdio: "ignore", shell: process.platform === "win32" });
let failed = false;
try {
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(`http://localhost:${PORT}/`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    channel: process.env.BROWSER_CHANNEL || undefined, // "msedge" on Windows: same engine as WebView2
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const page = await browser.newPage();
  await page.addInitScript(MOCK);
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && console.log(`[page ${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => console.log(`[page error] ${e.message}`));
  const t0 = Date.now();
  await page.goto(`http://localhost:${PORT}/index.html`);
  let st;
  let last = "";
  while ((Date.now() - t0) / 1000 < LIMIT_S) {
    st = await page.evaluate(() => window.__ars?.state());
    const line = JSON.stringify({ voice: st?.voice, voicePct: st?.voicePct, ears: st?.ears, earsPct: st?.earsPct, settled: st?.earsSettled });
    if (line !== last) console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${line}`);
    last = line;
    if (st && st.voice !== "loading" && st.earsSettled) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log("final state:", JSON.stringify(st));
  const settled = st && st.voice !== "loading" && st.earsSettled;
  if (!settled) {
    console.log(`NOT SETTLED after ${LIMIT_S}s: something still hangs.`);
    failed = true;
  } else {
    console.log("voice check:\n" + (await page.evaluate(() => window.__ars.voiceCheck())));
    // The natural voice runs natively in the app (Rust), so in a plain browser only the ears are checked.
    if (expectReady && !st.ears) failed = true;
  }
  await browser.close();
} finally {
  srv.kill();
}
process.exit(failed ? 1 : 0);
