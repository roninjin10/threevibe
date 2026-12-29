// Runs in a real browser against the compiled modules from npm run evidence.
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import assert from "node:assert/strict";
import { checkDiagnostics } from "./diagnostics.mjs";
import { launch } from "../bin/capture.mjs";

// WebGL clears the drawing buffer when its size changes. Both the direct
// renderer and the postprocessed preview must retain the same fixed pose.
async function checkCaptureResize(page) {
  const landscape = { width: 400, height: 250 };
  const portrait = { width: 240, height: 360 };
  const frame = () => page.locator("canvas").evaluate((el) => el.toDataURL());
  async function resize(size) {
    await page.setViewportSize(size);
    await page.waitForFunction(({ width, height }) => {
      const canvas = document.querySelector("canvas");
      return canvas?.width === width && canvas.height === height;
    }, size);
  }
  for (const scene of ["studio", "atelier/scene"]) {
    await page.setViewportSize(landscape);
    const url = pathToFileURL(".threevibe/preview/examples/" + scene + ".html");
    await page.goto(url.href + "?capture");
    await page.waitForFunction(() => window.ready);
    const initial = await frame();
    await resize(portrait);
    const resized = await frame();
    await resize(landscape);
    assert.ok(
      (await frame()) === initial,
      scene + " fixed frame changed after resize",
    );
    await page.setViewportSize(portrait);
    await page.reload();
    await page.waitForFunction(() => window.ready);
    assert.equal(await page.getByRole("button").count(), 0);
    assert.ok(
      (await frame()) === resized,
      scene + " portrait capture was unstable",
    );
  }
}

async function checkMotion(page) {
  const pose = () => page.locator("canvas").evaluate((el) => el.toDataURL());
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
  const clock = () => page.evaluate(() => window.clock());
  await page.setViewportSize({ width: 400, height: 250 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(
    pathToFileURL(".threevibe/preview/examples/studio.html").href,
  );
  await page.waitForFunction(() => window.ready);
  const initial = await pose();
  await settle();
  assert.ok((await pose()) === initial, "Studio rotated during reduced motion");
  await page.mouse.move(200, 125);
  await page.mouse.down();
  await page.mouse.move(260, 135, { steps: 3 });
  await page.mouse.up();
  await settle();
  assert.ok((await pose()) !== initial, "Orbit input did not redraw Studio");
  await page.goto(
    pathToFileURL(".threevibe/preview/examples/atelier/scene.html").href,
  );
  await page.waitForFunction(() => window.ready && window.phase?.() === 0);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.phase() === 1);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => window.phase() === 0);
  assert.equal(await clock(), 0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(() => window.clock() > 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await settle();
  const frozen = await clock();
  await settle();
  assert.equal(await clock(), frozen);
  // Resuming must not add the paused interval to the scene clock.
  const resume = await page.evaluate(() => performance.now());
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction((t) => window.clock() > t, frozen);
  const [t, now] = await page.evaluate(() => [
    window.clock(),
    performance.now(),
  ]);
  assert.ok(
    t - frozen <= (now - resume) / 1000 + 0.001,
    "Clock jumped over the pause",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(page.url() + "?capture");
  await page.waitForFunction(() => window.ready);
  assert.equal(await clock(), 1.25);
  assert.equal(await page.getByRole("button").count(), 0);
}

const browser = await launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const { outputFiles } = await build({
    entryPoints: ["test/lifecycle.browser.mjs"],
    bundle: true,
    write: false,
    platform: "browser",
  });
  await page.addScriptTag({ content: outputFiles[0].text });
  const counts = await page.evaluate(() => window.result);
  assert.deepEqual(errors, []);
  assert.deepEqual(counts, {
    renderer: 1,
    geometry: 1,
    material: 1,
    target: 1,
    shadow: 1,
    texture: 1,
  });
  await checkCaptureResize(page);
  await page.setViewportSize({ width: 480, height: 300 });
  await page.goto(
    pathToFileURL(".threevibe/preview/examples/studio.html").href,
  );
  await page.waitForFunction(() => window.ready);
  assert.equal(await page.locator("canvas").getAttribute("aria-label"), await page.title());
  assert.equal(await page.getByRole("button").count(), 0);
  await page.mouse.move(240, 150);
  await page.mouse.down();
  await page.mouse.move(300, 160, { steps: 3 });
  await page.mouse.up();
  await page.setViewportSize({ width: 512, height: 320 });
  await page.waitForFunction(
    () => document.querySelector("canvas")?.width === 512,
  );
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  await page.waitForFunction(() => !document.querySelector("canvas"));
  assert.deepEqual(errors, []);
  // Observe time and user actions independently through the shader uniforms.
  await page.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype;
    const getLocation = gl.getUniformLocation;
    gl.getUniformLocation = function (program, name) {
      const location = getLocation.call(this, program, name);
      if ((name === "phase" || name === "clock") && location)
        window[name] = () => this.getUniform(program, location);
      return location;
    };
  });
  await page.goto(pathToFileURL(".threevibe/preview/examples/atelier/scene.html").href);
  const toggle = page.getByRole("button", { name: "Toggle Sun color" });
  await toggle.waitFor();
  await page.waitForFunction(() => window.ready && window.phase?.() === 0);
  await page.keyboard.press("Tab");
  assert.ok(await toggle.evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.phase() === 1);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => window.phase() === 0);
  await page.mouse.click(256, 160);
  await page.waitForFunction(() => window.phase() === 1);
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  await toggle.waitFor({ state: "detached" });
  await checkMotion(page);
  await page.close();
  const atelier = await browser.newPage({
    viewport: { width: 400, height: 250 },
  });
  atelier.on("pageerror", (e) => errors.push(e.message));
  atelier.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const bundle = await build({
    entryPoints: ["test/atelier.browser.mjs"],
    bundle: true,
    write: false,
    platform: "browser",
  });
  await atelier.addScriptTag({ content: bundle.outputFiles[0].text });
  await atelier.evaluate(() =>
    Promise.race([
      window.finished,
      new Promise((resolve) => {
        function check() {
          if (window.checkHit) resolve(true);
          else requestAnimationFrame(check);
        }
        check();
      }),
    ]),
  );
  const scale = () => atelier.evaluate(() => window.emberScale());
  await atelier.mouse.move(200, 125);
  assert.equal(await scale(), 1.32);
  await atelier.mouse.move(1, 1);
  assert.equal(await scale(), 1);
  await atelier.mouse.move(200, 125);
  assert.equal(await scale(), 1.32);
  await atelier.locator("canvas").dispatchEvent("pointerleave");
  assert.equal(await scale(), 1);
  await atelier.mouse.move(201, 125);
  assert.equal(await scale(), 1.32);
  await atelier.mouse.click(200, 125);
  await atelier.evaluate(() => window.checkHit());
  const released = await atelier.evaluate(() => window.finished);
  assert.deepEqual(released, {
    composer: 1,
    passes: 3,
    targets: 13,
    model: 2,
    clicks: 1,
  });
  assert.deepEqual(errors, []);
  const clicking = await browser.newPage({
    viewport: { width: 400, height: 250 },
  });
  clicking.on("pageerror", (e) => errors.push(e.message));
  clicking.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const clickBundle = await build({
    entryPoints: ["test/click.browser.mjs"],
    bundle: true,
    write: false,
    platform: "browser",
  });
  await clicking.addScriptTag({ content: clickBundle.outputFiles[0].text });
  await clicking.waitForFunction(() => window.ready);
  await clicking.mouse.move(200, 125);
  await clicking.mouse.down();
  await clicking.mouse.move(260, 125, { steps: 3 });
  await clicking.mouse.up();
  assert.equal(await clicking.evaluate(() => window.clicks), 0);
  await clicking.mouse.click(200, 125);
  assert.equal(await clicking.evaluate(() => window.clicks), 1);
  await clicking.evaluate(() => {
    window.finish();
    return window.finished;
  });
  assert.deepEqual(errors, []);
  await checkDiagnostics(browser);
  console.log("Atelier WebGL, picking and cleanup verified", released);
  console.log("Interactive preview resized and unmounted cleanly");
  console.log("WebGL2 animation and scoped disposal verified", counts);
} finally {
  await browser.close();
}
