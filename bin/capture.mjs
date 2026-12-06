import { chromium } from "playwright";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
export function launch() {
  const executablePath =
    process.env.CHROMIUM_PATH ||
    [
      chromium.executablePath(),
      "/ms-playwright/chromium-1248/chrome-linux64/chrome",
    ].find((p) => existsSync(p));
  return chromium.launch({
    executablePath,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
}
export async function capture(html, png) {
  const browser = await launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(pathToFileURL(html).href + "?capture");
    await page
      .waitForFunction(() => window.ready || window.failed, null, {
        timeout: 45000,
      })
      .catch((e) => {
        throw Error(errors.join("\n") || e.message);
      });
    if (errors.length) throw Error(errors.join("\n"));
    const stats = await page.evaluate(() => {
      const c = document.querySelector("canvas"),
        gl = c.getContext("webgl2");
      if (!gl || gl.isContextLost()) throw Error("WebGL2 unavailable");
      const pixels = new Uint8Array(c.width * c.height * 4);
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.getError() !== gl.NO_ERROR) throw Error("WebGL error");
      const colors = new Set(),
        sum = [0, 0, 0],
        sq = [0, 0, 0];
      let n = 0;
      for (let i = 0; i < pixels.length; i += 28) {
        colors.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
        n++;
        for (let j = 0; j < 3; j++) {
          const v = pixels[i + j];
          sum[j] += v;
          sq[j] += v * v;
        }
      }
      return {
        colors: colors.size,
        deviation: Math.sqrt(
          Math.max(...sum.map((s, i) => sq[i] / n - (s / n) ** 2)),
        ),
      };
    });
    if (stats.colors < 32 || stats.deviation < 4)
      throw Error("Blank or low-variance frame " + JSON.stringify(stats));
    mkdirSync(dirname(png), { recursive: true });
    await page.locator("canvas").screenshot({ path: png });
    if (errors.length) throw Error(errors.join("\n"));
    console.log(png, stats, "0 browser errors");
  } finally {
    await browser.close();
  }
}
