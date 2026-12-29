# WebGL evidence

These frames came from the checked-in examples in a Cloudflare Sandbox using the Playwright image, headless Chromium revision 1248 and ANGLE SwiftShader. Each image is a 1280 × 800 canvas screenshot. The capture draws once at time zero, then once at elapsed time 1.25 seconds with a 1/60 second delta. This makes time-based shader patterns reproducible without waiting for wall time. Resizing a `?capture` preview redraws the same pose at the new size without calling the scene’s frame hook again.

| Program | Sampled RGB colors | Largest channel standard deviation | Browser errors |
| --- | ---: | ---: | ---: |
| [Atelier](atelier.png) | 32,237 | 74.07 | 0 |
| [Field](field.png) | 1,262 | 51.36 | 0 |
| [Orbit](orbit.png) | 1,186 | 66.54 | 0 |
| [Porcelain](porcelain.png) | 8,717 | 39.97 | 0 |
| [Shader](shader.png) | 27,847 | 71.44 | 0 |
| [Studio](studio.png) | 13,642 | 74.30 | 0 |

Run `npm ci`, `npx playwright install --with-deps chromium` and `npm run webgl`. To select an existing Chromium executable set `CHROMIUM_PATH`. The [capture code](../../bin/capture.mjs) reads the WebGL2 framebuffer, samples every seventh pixel and requires at least 32 colors and a standard deviation of at least 4 on one eight-bit channel. It also fails on WebGL readback errors, a lost context, console errors or uncaught page errors.

The [second browser test](../../test/lifecycle.browser.mjs) compares two frames from the animated studio, loads a real texture from a data URI, renders to an extra target, closes the Effect scope and checks disposal counts. CI uploads fresh PNGs as `webgl-frames`. Pixel values may vary by Chromium version and graphics driver. The checks detect blank frames and runtime errors. Review composition visually when changing scenes.


[Atelier’s browser test](../../test/atelier.browser.mjs) compares frames with and without a loaded glTF prism, then clicks the sun at fixed time. It verifies the recipe, object, world point, projected coordinates, hover response and changed pixels. After closing the scope it checks disposal of three passes, 13 targets, the composer and the model geometry and material, then dispatches another click to check listener removal.
