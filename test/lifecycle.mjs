// Runs in a real browser against the compiled modules from npm run evidence.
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
  console.log("WebGL2 animation and scoped disposal verified", counts);
} finally {
  await browser.close();
}
