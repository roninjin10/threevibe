import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const scene = `geometry Ball sphere {}
material Red standard { emissive #ff0000 }
mesh Subject { geometry Ball; material Red }
camera Eye perspective { fov 40 }
scene Preview {
  camera Eye
  roots Subject
  state active 0
  on activate(Subject, "Toggle size") { active = 1 - active }
  on frame(dt, t) { ctx.get(Subject).scale.setScalar(1 + active) }
}`;
const shader = `shader Broken {
  vertex \`void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }\`
  fragment \`void main() { gl_FragColor = vec4(brokenUniform, 1.0); }\`
}
material Red shader { shader Broken }`;

export async function checkDiagnostics(browser) {
  const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
  const dir = mkdtempSync("preview-");
  const file = dir + "/demo.three";
  writeFileSync(file, scene);
  const dev = spawn(
    process.execPath,
    ["bin/threevibe.mjs", "dev", file, "--port", "0"],
    {
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const exit = once(dev, "exit");
  try {
    let url;
    for await (const line of createInterface({ input: dev.stdout })) {
      if (line.startsWith("http://")) {
        url = line;
        break;
      }
    }
    assert.ok(url, "Preview server did not start");
    await page.goto(url);
    const button = page.getByRole("button", { name: "Toggle size" });
    const alert = page.getByRole("alert", { name: "Scene diagnostics" });
    const focused = (item) =>
      item.evaluate((el) => el === document.activeElement);
    await button.evaluate((el) => {
      window.clicks = 0;
      el.addEventListener("click", (e) => {
        if (e.isTrusted) window.clicks++;
      });
    });
    await page.keyboard.press("Tab");
    assert.ok(await focused(button));
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => window.clicks), 1);
    writeFileSync(file, scene.replace("fov 40", "fov 999"));
    await alert.waitFor();
    assert.match(await alert.innerText(), /fov/);
    assert.ok(await focused(alert));
    await page.keyboard.press("Space");
    await page.keyboard.press("Shift+Tab");
    assert.notEqual(
      await page.evaluate(() => document.activeElement.tagName),
      "BUTTON",
    );
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => window.clicks), 1);
    assert.ok(await page.locator("main").evaluate((el) => el.inert));
    async function edit(source) {
      const loaded = page.waitForEvent("load");
      writeFileSync(file, source);
      await loaded;
      await page.waitForFunction(() => window.ready || window.failed);
    }
    for (const [material, expected] of [
      [shader, /Fragment shader compilation failed.*brokenUniform/],
      [
        'texture Paint { url "missing.png?token=private#hidden" }\nmaterial Red standard { map Paint }',
        /Could not load missing\.png/,
      ],
    ]) {
      await edit(
        scene.replace("material Red standard { emissive #ff0000 }", material),
      );
      const { ready, failed } = await page.evaluate(() => ({
        ready: window.ready,
        failed: window.failed,
      }));
      assert.equal(ready, false);
      assert.match(failed, expected);
      assert.doesNotMatch(failed, /private|token|hidden|\n\s*at /);
      assert.equal(await alert.innerText(), failed);
      assert.ok(await focused(alert));
      assert.equal(await page.locator("canvas, button").count(), 0);
      assert.equal(await alert.evaluate((el) => el.scrollWidth), 320);
    }
    await edit(scene);
    assert.equal(await alert.count(), 0);
    await page.keyboard.press("Tab");
    assert.ok(await focused(button));
    console.log(
      "Preview diagnostics, keyboard isolation and recovery verified",
    );
  } finally {
    dev.kill();
    await exit;
    await page.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
