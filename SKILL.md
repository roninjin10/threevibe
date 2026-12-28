---
name: threevibe
description: Write, check, preview and render Three.js scenes in the ThreeVibe superset of VibeLang. Use for .three files, scene graphs, procedural geometry, typed GLSL uniform bindings, scoped WebGL resources and reproducible screenshots.
---

# ThreeVibe

A `.three` file is a VibeLang module. Spend the scene syntax on geometry, materials, lights and composition. Keep algorithms in ordinary Vibe functions and reach for raw Three.js in a factory or frame hook.

## Get a frame first

Use Node 26.15.1. From the repository root run `npm ci` and `node bin/threevibe.mjs help`. In a project with the built package installed, use `npx threevibe`. The source release supports `npm pack`. Read `docs/language.md` for every property.

Choose a starting point by the visual result.

- For multi-file imports, physical glass, a glTF model, raycasting and bloom, start with `examples/atelier/scene.three`. Click the sun to test the state change.
- For metal, reflections and contact shadows, read `examples/studio.three`.
- For nested transforms or a moving camera target, read `examples/orbit.three`.
- For thousands of copies, read `examples/field.three` and supply a deterministic layout.
- For procedural surfaces, read `examples/shader.three`.
- For custom geometry and typed effects, read `examples/porcelain.three`.

Start a new file with one subject and a camera.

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

## Compose

1. Name the subject and decide what should fill the frame. Use perspective for depth or orthographic `size` for an exact vertical span. Set `lookAt` explicitly for an off-center subject.
2. Define geometry and material once. Use `mesh` for each pose. Give each object one parent. Put only top-level objects and unparented lights in `roots`. A material needs lighting unless it emits light or supplies its own shader.
3. Separate fields with newlines or semicolons. Use space-separated vectors and unquoted `#rrggbb`. Rotations are radians, perspective FOV is degrees and frame times are seconds.
4. Use `state phase 0` and `on frame(dt, t)` for motion. Mutate `ctx.get(Subject)`. Avoid allocating materials or geometry inside the loop. Register extra disposable resources with `ctx.own`.
5. Bind every `uniform name float|vec2|vec3|vec4|sampler2D` on the shader material with `bind name values`. Declare the uniform once outside the backtick GLSL. Run a browser check to catch GLSL compile errors.
6. Prefer `texture Name { url "…" }` for images. If calling `loadTexture` directly, handle the typed `AssetError` or let it propagate and arrange disposal on success.

7. Import shared recipes with `import { Glass } from "./materials.three"`. Keep variants precise with `ctx.get` and update typed uniforms with `ctx.uniform(Core, "clock", t)`.
8. Share numeric state between `on click(hit)`, `on hover(hit)` and frame hooks. Compare `hit.target` to the recipe. Use `model` for GLB/glTF, and reference a named `postprocess` in the scene for bloom and tone mapping.
9. Run `dev file.three --port 4173` for live reload across imports. Integrate with Vite via the default plugin factory from `threevibe/vite`.

## Verify before handing off

```sh
node bin/threevibe.mjs check examples/studio.three
node bin/threevibe.mjs lower examples/studio.three
node bin/threevibe.mjs dev examples/studio.three --static
npx playwright install chromium
node bin/threevibe.mjs render examples/studio.three
```

Substitute your file. Fix each domain diagnostic at its source. Vibe errors keep the original line. Inspect `lower` for generated columns. Never edit emitted files. Open the HTML path printed by `dev --static` to test orbit interaction. Inspect the PNG in `docs/evidence/` for clipping, lighting and silhouette. Pixel variance alone cannot tell you whether a composition works.

For compiler or runtime changes run `npm run build`, `npm test` and `npm run webgl`. Report the source, exact verification commands, screenshot location and any untested paths.

## Tested examples

<!-- smithers:examples -->
- The ThreeVibe and Vibe examples in the guides typecheck. The prompt command prints SKILL.md. [Test](https://github.com/roninjin10/threevibe/blob/main/test/guides.test.mjs#L18)
<!-- tests 2c1e4b155cdd4b2328bd10f0b9df2c28e90c1762aa47519235251b82a04d83d1 -->
<!-- /smithers:examples -->
