# ThreeVibe

[![CI](https://github.com/roninjin10/threevibe/actions/workflows/ci.yml/badge.svg)](https://github.com/roninjin10/threevibe/actions/workflows/ci.yml)

Write a Three.js scene in [VibeLang](https://github.com/smithersai/vibelang). Name the shapes, materials and lights once. The compiler checks the references, the browser draws the scene, and an Effect scope owns the GPU resources.

[![Copper knot hovering over a blue plinth](docs/evidence/studio.png)](examples/studio.three)

Save this as `knot.three` and drag to orbit in the generated preview.

```three
geometry Loop torusKnot { radius 1; tube 0.3 }
material Copper physical { color #f97743; metalness 0.9; roughness 0.22 }
mesh Knot { geometry Loop; material Copper }
camera Eye perspective { pos 0 1 7; fov 38; orbit true }
scene Foundry {
  camera Eye
  roots Knot
  background #101c36
  environment studio
  state angle 0
  on frame(dt, t) {
    angle += dt * 0.4
    ctx.get(Knot).rotation.y = angle
  }
}
```

## First frame

Use Node 26.15.1 and an ESM project. From this repository's root, `npm ci` builds the compiler and runtime through the `prepare` script.

```sh
npm ci
node bin/threevibe.mjs check knot.three
node bin/threevibe.mjs dev knot.three
# Open http://127.0.0.1:4173 and edit knot.three
```

Try `roughness 1.2` or `material Coper`. Both fail before Chromium starts. Inside the frame body, try `ctx.get(Knot).rotaton`. The real Vibe checker reports the misspelled property on its original `.three` line.

This alpha source release pins VibeLang and its runtime to 0.0.16, Effect to 4.2.1 and Three.js to 0.187.0 in the [package manifest](package.json) and [lockfile](package-lock.json).

To try it in another ESM project, run `npm pack` in this checkout after `npm ci`. Copy the tarball and `knot.three` into the other project's root, then run

```sh
npm install ./threevibe-0.1.0.tgz
npx --no-install threevibe check knot.three
```

Expect `checked knot.three`. Run `npx --no-install threevibe dev knot.three` to open the same preview server.

## Build an interactive scene

[![Atelier, a plasma sun inside glass and brass orbits](docs/evidence/atelier.png)](examples/atelier/scene.three)

Run `node bin/threevibe.mjs dev examples/atelier/scene.three --port 4173`. Hover over the Sun to enlarge its satellite. Move the pointer away to restore its size. Click the Sun to switch between cyan and amber. With a keyboard, Tab to **Toggle Sun color** and press Enter or Space. Edit the [shared materials](examples/atelier/materials.three) to see the glass, emission and shader change on reload.

Use named imports such as `import { Glass, Orb } from "./materials.three"`. The CLI checks all reachable modules together. `ctx.get(Eye)` knows the camera variant, and `ctx.uniform(Core, "clock", t)` checks the uniform name and value. [Atelier](examples/atelier/scene.three) also loads an embedded glTF, combines bloom with ACES and shares state across pointer and frame hooks.

For a standalone HTML preview use `dev knot.three --static`. For Vite, add the plugin in your config and import a scene from a relative `.three` path in your app. Keep the [mount scope](docs/language.md#typescript-and-effect) alive until unmount.

```js
import threevibe from "threevibe/vite"
export default { plugins: [threevibe()] }
```

## Gallery

Click a frame to read the complete program. Each PNG came from a real Chromium WebGL2 canvas in Cloudflare Sandbox.

| [Tides · 2,025 instances](examples/field.three) | [Solstice · nested orbits](examples/orbit.three) |
| --- | --- |
| [![Tidal columns](docs/evidence/field.png)](examples/field.three) | [![Ringed planet](docs/evidence/orbit.png)](examples/orbit.three) |
| [Iris · animated GLSL](examples/shader.three) | [Still life · procedural lathe](examples/porcelain.three) |
| [![Marbled globe](docs/evidence/shader.png)](examples/shader.three) | [![Three ceramic vessels](docs/evidence/porcelain.png)](examples/porcelain.three) |

## What runs

A `.three` file is a Vibe module with contextual scene declarations. [The front end](src/compiler.ts) lowers them line for line into typed, lazy recipes. Ordinary imports, brands, errors, effects and functions pass through. `vibe` checks the result alongside TypeScript and emits JavaScript, declarations and maps. An esbuild bundle puts the scene and runtime into a single HTML file.

[The runtime](src/runtime.ts) shares geometry and material instances within a mount. Its finalizer releases resources in reverse order on scope close, including a partial mount that failed loading a texture. The [browser lifecycle test](test/lifecycle.browser.mjs) checks that animation changes the pixels and observes actual disposal events.

| Command after `node bin/threevibe.mjs` | Result |
| --- | --- |
| `lower examples/studio.three` | Print the Vibe module |
| `check examples/*.three` | Validate the graph and run Vibe with `--noEmit` |
| `build examples/*.three` | Write JS, declaration sidecars, maps and bundled previews |
| `dev examples/orbit.three` | Serve on localhost with live reload and a compiler error overlay |
| `render examples/shader.three` | Validate the WebGL frame and write `docs/evidence/shader.png` |
| `prompt` | Print [SKILL.md](SKILL.md) for an agent |

## Verify

`npm test` rebuilds the package before running the compiler, runtime and Vite tests. Use the WebGL checks for rendering and browser interaction.

```sh
npm test
npx playwright install --with-deps chromium
npm run webgl
```

[Render method and measurements](docs/evidence/README.md) · [Complete language reference](docs/language.md) · [Agent instructions](SKILL.md)

The lowering approach follows [fucorytweetlang](https://github.com/roninjin10/fucorytweetlang) and [Vibe a Lang](https://github.com/smithersai/vibelang/blob/vibe/docs/user/src/vibelang-features/vibe-a-lang.md). [VIP-84](https://github.com/smithersai/vibelang/blob/vibe/docs/design/vips/0084-project-file-types.md) is a proposal. Use this CLI for `.three` files. GLSL compilation happens in WebGL. The preview reports shader failures and missing assets in the scene diagnostics panel. In `dev`, save a corrected scene to reload it and restore the controls. Run `render` when changing shader code.

## Tested examples

<!-- smithers:examples -->
- The ThreeVibe and Vibe examples in the guides typecheck. The prompt command prints SKILL.md. [Test](https://github.com/roninjin10/threevibe/blob/main/test/guides.test.mjs#L18)
<!-- tests 2c1e4b155cdd4b2328bd10f0b9df2c28e90c1762aa47519235251b82a04d83d1 -->
<!-- /smithers:examples -->

[Refresh these examples](https://github.com/smithersai/action/blob/40d0826e9f0fab38e189aa64ab8fa6a25af23303/docs/README.md) after changing the tests.

## Lowering benchmark

From a checkout with Node 26.15.1, run `npm ci` once, then
`npm run --silent bench`. Each sample calls `lower()` from `threevibe/compiler` on
7 checked-in examples. The benchmark reads the files before timing and
doesn't run the generated programs.

Run `npm run --silent bench -- --check` for one pass without warmups or timing
samples. Both commands verify the output digest and reject a camera whose near
plane is beyond the far plane (near < far on line 1). The JSON names the failing
input in `rejected`. A missing or unexpected diagnostic stops the run.

The full benchmark reports import plus the first pass (`firstMs` and `firstCpuMs`),
then 31 whole-corpus wall times after 15 warmups, with median and p95 in
milliseconds. Compare runs on the same machine and Node version with matching
input and output hashes. Every pass checks the generated output outside the
timer. If it changes intentionally, review the code and source mappings before
updating the expected digest in [the benchmark](bench/lower.mjs).
