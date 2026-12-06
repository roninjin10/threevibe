// Runs in a real browser against the compiled modules from npm run evidence.
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import assert from "node:assert/strict";
import { launch } from "../bin/capture.mjs";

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
  await page.setViewportSize({ width: 480, height: 300 });
  await page.goto(
    pathToFileURL(".threevibe/preview/examples/studio.html").href,
  );
  await page.waitForFunction(() => window.ready);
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
  console.log("Interactive preview resized and unmounted cleanly");
  console.log("WebGL2 animation and scoped disposal verified", counts);
} finally {
  await browser.close();
}
