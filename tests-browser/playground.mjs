import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYGROUND_CHROMIUM ? { executablePath: process.env.PLAYGROUND_CHROMIUM } : {}),
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
// Detect actual typeset formula images, not the renderer's plain-text fallback.
await page.addInitScript(() => {
  const drawImage = CanvasRenderingContext2D.prototype.drawImage;
  window.__arsImageDraws = 0;
  CanvasRenderingContext2D.prototype.drawImage = function (...args) {
    window.__arsImageDraws++;
    return drawImage.apply(this, args);
  };
});
const errors = [], external = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
page.on("request", request => { if (/^https?:/i.test(request.url())) external.push(request.url()); });
const complete = () => page.waitForFunction(() => document.querySelector("#runtime")?.textContent?.startsWith("Complete"), null, { timeout: 30000 });
const iframe = box => page.frameLocator(`iframe[title="ARS explanation box ${box}"]`);
const pixels = async box => iframe(box).locator("#canvas").evaluate(canvas => {
  const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 20) count++;
  return count;
});
try {
  await page.goto(pathToFileURL(path.resolve("dist-playground/ARS-Visual-Lab.html")).href);
  await complete();
  const engine = iframe(1).locator(".simulation3d");
  assert.equal(await engine.count(), 1, "all phases must update the same simulation");
  assert.equal(await engine.locator("canvas").count(), 1);
  await engine.getByRole("button", { name: "Compression" }).click();
  assert.equal(await engine.getAttribute("data-phase"), "compression");
  assert.match(await engine.locator(".sim-valves").textContent(), /Both valves closed/);
  await engine.locator(".sim-scrub").evaluate(input => { input.value = "540"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  assert.equal(await engine.getAttribute("data-phase"), "exhaust");
  await engine.getByRole("button", { name: "Power", exact: true }).click();
  assert.equal(await engine.getAttribute("data-phase"), "power");
  if (process.env.PLAYGROUND_SCREENSHOTS) await page.screenshot({path: process.env.PLAYGROUND_SCREENSHOTS + "/engine.png"});
  await engine.getByRole("button", { name: "Play cycle" }).click();
  await engine.getByRole("button", { name: "Pause", exact: true }).click();
  await page.locator("#sample").selectOption("7");
  await complete();
  const pendulum = iframe(1).locator(".simulation3d");
  assert.match(await pendulum.locator(".sim-valves").textContent(), /2.46 s/);
  await pendulum.locator(".sim-param input").first().evaluate(input => { input.value = "2.5"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  assert.match(await pendulum.locator(".sim-valves").textContent(), /3.17 s/);
  if (process.env.PLAYGROUND_SCREENSHOTS) await page.screenshot({path: process.env.PLAYGROUND_SCREENSHOTS + "/pendulum.png"});
  // General-purpose animated scene: no turbine behavior is hard-coded in the renderer.
  await page.locator("#sample").selectOption("8");
  await complete();
  const machine = iframe(1).locator(".animated-scene");
  assert.equal(await machine.count(), 1);
  const clock = machine.locator(".scene-time");
  await machine.getByRole("button", { name: "Pause", exact: true }).click();
  await machine.getByRole("button", { name: "Restart", exact: true }).click();
  assert.equal(await clock.textContent(), "0.0 s");
  const original = await machine.locator("canvas").screenshot();
  await machine.getByRole("combobox", { name: "Animation speed" }).selectOption("2");
  await machine.getByRole("button", { name: "Play", exact: true }).click();
  await clock.evaluate(el => new Promise((resolve,reject) => {
    const deadline=performance.now()+10000;
    const observe = () => parseFloat(el.textContent) >= .5 ? resolve() : performance.now()>deadline ? reject(new Error("Motion clock did not advance")) : requestAnimationFrame(observe);
    observe();
  }));
  await machine.getByRole("button", { name: "Pause", exact: true }).click();
  const pausedClock = await clock.textContent();
  const moved = await machine.locator("canvas").screenshot();
  assert.notDeepEqual(original, moved, "local motion must actually change rendered pixels");
  assert.equal(await clock.textContent(), pausedClock, "pausing freezes motion");
  if (process.env.PLAYGROUND_SCREENSHOTS) await page.screenshot({path: process.env.PLAYGROUND_SCREENSHOTS + "/animated-turbine.png"});
  await page.locator("#sample").selectOption("0");
  await complete();
  assert.equal(await page.locator("#tabs button").count(), 2, "ZOOM must preserve the overview");
  assert.ok(await pixels(1) > 1000, "overview canvas must contain visible ink");
  await page.getByRole("tab", { name: /Box 2/ }).click();
  assert.ok(await pixels(2) > 1000, "zoom board must contain visible ink");
  await page.getByRole("tab", { name: /Box 1/ }).click();
  if (process.env.PLAYGROUND_SCREENSHOTS) await page.screenshot({path: process.env.PLAYGROUND_SCREENSHOTS + "/overview.png"});
  for (let sample = 1; sample < 6; sample++) {
    await page.locator("#sample").selectOption(String(sample));
    await complete();
    if (sample === 1) assert.equal(await iframe(1).locator(".scene3d canvas").count(), 1, "WebGL scene must be present");
    assert.ok(await pixels(1) > 500, `sample ${sample} must paint visible ink`);
    if (sample === 2) assert.ok(await iframe(1).locator("#canvas").evaluate(() => window.__arsImageDraws > 0), "MathJax must render actual formula images");
    if (process.env.PLAYGROUND_SCREENSHOTS) await page.screenshot({path: process.env.PLAYGROUND_SCREENSHOTS + `/sample-${sample}.png`});
  }
  // Test a new transparent ellipsoid and the same diagnostics panel used in the desktop app.
  await page.locator("#source").fill('TITLE Rounded cutaway\nSAY A transparent shell.\nDRAW {"k":"scene3d","area":[25,25,950,550],"spin":false,"objects":[{"type":"ellipsoid","size":[8,3,3],"finish":"glass","opacity":0.25,"c":"blue"},{"type":"ellipsoid","p":[-1.5,-0.3,0],"size":[2.4,1.6,1.6],"c":"amber"},{"type":"ellipsoid","p":[1.5,-0.3,0],"size":[2.4,1.6,1.6],"c":"amber"},{"type":"arrow","from":[0,1.5,0],"to":[0,3,0],"c":"green"}]}');
  await page.locator("#all").click();
  await complete();
  assert.equal(await iframe(1).locator(".scene3d canvas").count(), 1);
  await page.locator('iframe[title="ARS explanation box 1"]').evaluate(frame=>frame.contentWindow.postMessage({source:"ars-playground",type:"diagnostics",id:99,text:"Model: Haiku · high effort\nFirst DRAW: 2.1s\nAccepted draw commands: scene3d ×1"},"*"));
  await iframe(1).getByRole("button",{name:"Stats",exact:true}).click();
  assert.match(await iframe(1).locator("#visual-details").textContent(), /high effort/);
  assert.match(await iframe(1).locator("#visual-details").textContent(), /0 skipped/);
  if(process.env.PLAYGROUND_SCREENSHOTS)await page.screenshot({path:process.env.PLAYGROUND_SCREENSHOTS+"/diagnostics.png"});
  await iframe(1).getByRole("button",{name:"Stats",exact:true}).click();
  if(process.env.PLAYGROUND_SCREENSHOTS)await page.screenshot({path:process.env.PLAYGROUND_SCREENSHOTS+"/ellipsoid.png"});
  // Editing and diagnostics: invalid lines are skipped, valid drawing lines still work.
  await page.locator("#source").fill('TITLE Custom\nSAY A test drawing.\nDRAW {"k":"circle","p":[500,300,120],"fill":true}\nDRAW {oops}');
  assert.match(await page.locator("#validation").textContent(), /1 rejected/);
  await page.locator("#all").click();
  await complete();
  assert.ok(await pixels(1) > 500);
  await page.locator("#reset").click();
  assert.equal(await page.locator("iframe").count(), 0);
  await page.locator("#source").fill('TITLE Steps\nSAY One.\nDRAW {"k":"circle","p":[200,200,70]}\nSAY Two.\nDRAW {"k":"rect","p":[450,100,200,140]}');
  await page.locator("#speed").selectOption("4");
  await page.locator("#step").click();
  await page.waitForFunction(() => document.querySelector("#position")?.textContent === "1 / 2");
  assert.match(await page.locator("#runtime").textContent(), /Paused/);
  await page.locator("#play").click();
  await complete();
  assert.equal(await page.locator("#position").textContent(), "2 / 2");
  assert.deepEqual(external, [], "standalone playground must never request network resources");
  assert.deepEqual(errors, [], "browser must have no uncaught errors");
  console.log("Playground passed: nine real-renderer samples, interactive simulations and general animated scenes, zoom/back, edit validation, step/replay, zero external requests.");
} finally {
  if (errors.length) console.error("Browser errors:", errors);
  await browser.close();
}
