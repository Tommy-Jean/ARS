import { build } from "vite";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

async function bundle(entry, name) {
  const result = await build({
    configFile: false, publicDir: false, logLevel: "warn",
    build: {
      target: "es2022", write: false, minify: "esbuild",
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      lib: { entry, name, formats: ["iife"] },
      rollupOptions: { output: { inlineDynamicImports: true } },
    }
  });
  const outputs = Array.isArray(result) ? result.flatMap(r => r.output) : result.output;
  const chunks = outputs.filter(o => o.type === "chunk");
  if (chunks.length !== 1 || outputs.some(o => o.type === "asset")) throw new Error("Playground bundle must be self-contained");
  return chunks[0].code;
}
const escapeScript = code => code.replace(/<\/script/gi, "<\\/script");
const script = code => "<script>" + escapeScript(code) + "</script>";
const frameCode = await bundle("playground/board.ts", "ARSBoard");
const frame = (await readFile("board.html", "utf8"))
  .replace(/<link[^>]*href="\/src\/board.css"[^>]*>/, "")
  .replace(/<script type="module" src="\/src\/board.ts"><\/script>/, () => script(frameCode));
const appCode = await bundle("playground/app.ts", "ARSPlayground");
const template = await readFile("playground/index.html", "utf8");
const html = template
  .replace("<!-- BOARD_BUNDLE -->", () => script("window.__ARS_BOARD_HTML__=" + JSON.stringify(frame) + ";"))
  .replace("<!-- APP_BUNDLE -->", () => script(appCode));
const out = path.resolve("dist-playground", "ARS-Visual-Lab.html");
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, html);
console.log(`Portable playground: ${out} (${(Buffer.byteLength(html)/1e6).toFixed(2)} MB)`);
