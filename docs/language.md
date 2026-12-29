# The ThreeVibe language

A `.three` module can contain ordinary VibeLang, including `effect function`, `error`, `brand`, TypeScript imports and raw Three.js calls. Twelve contextual forms describe a scene. Each one declares an exported immutable recipe. A mount turns only reachable recipes into Three.js objects.

## Syntax and names

```text
module      := (vibe-line | declaration)*
declaration := "export"? form Name variant? "{" statement* "}" ";"?
form        := geometry | material | mesh | group | instanced | light
             | camera | shader | texture | model | postprocess | scene
statement   := field argument+ (newline | ";" | end-of-body)
             | ("on frame(dt, t)" | "on click(hit)" | "on hover(hit)" | "on leave()") "{" vibe-body "}"
             | "on activate(" Name "," quoted-label ")" "{" vibe-body "}"
```

Start each declaration on a fresh top-level line. The name follows the keyword on that line. Use a valid JS binding name. `__tv` is reserved for the generated runtime import. Multiple properties on one line need semicolons. Separate vector components and names with spaces. Use `//` or `/* … */` comments. A property takes literal arguments on the same line, except for multiline GLSL strings and frame blocks. Scalar literals accept decimal and scientific notation. Numbers must be finite. Angles use radians except for perspective FOV.

Names are case sensitive and unique within the module. References can point forward. The compiler rejects unknown names, wrong kinds, cycles and objects with two parents in one scene. Different scenes may share recipes. Give two meshes the same geometry and material to share buffers within a scene. Each mesh still gets its own transform. Use ordinary imports for helpers and factories. Import recipes by name with a relative path ending in `.three`, for example `import { Copper as Metal, Loop } from "./materials.three"`. The project compiler follows named and side-effect imports transitively. Keep modules inside the working directory. Local references are validated during lowering. Vibe checks imported recipe kinds and shader bindings across files. The runtime also rejects shared parents at mount time.

Block comments may start after a declaration or end before one on the same line. An expression such as `mesh instanceof Object` remains ordinary Vibe. Braces inside regular expressions leave declaration and hook boundaries unchanged.

## Geometry

```three
geometry Body cylinder { radius 1; top 0.75; height 2; segments 48 }
geometry Ring torus { tube 0.08 }
```

| Variant | Fields and defaults |
| --- | --- |
| `box` | `width 1`, `height 1`, `depth 1` |
| `sphere` | `radius 1`, `segments 64` around the equator, half as many rows rounded up |
| `plane` | `width 1`, `height 1`, `segments 64` along both axes. Faces +Z |
| `torus` | `radius 1`, `tube 0.2`, `segments 64` |
| `torusKnot` | `radius 1`, `tube 0.28`, `segments 64`. Uses three times that many tubular segments |
| `cylinder` | `radius 1` at the bottom, `top` defaults to that radius, `height 1`, `segments 64` |
| `cone` | `radius 1`, `height 1`, `segments 64` |
| `icosahedron` | `radius 1`, `detail 0` |
| `custom` | Required `make FunctionName`, a zero-argument factory returning a fresh `THREE.BufferGeometry` |

Dimensions are positive. Segments are integers from 3 to 1,024 and detail is an integer from 0 to 32. The lowerer checks literals. [Vibe brands](../src/domain.vibe) refine dimensions, unit intervals and FOV at the runtime boundary.

```three
import * as THREE from "three"
function gem() { return new THREE.OctahedronGeometry(1, 0) }
geometry Crystal custom { make gem }
```

## Materials and textures

Colors are six-digit hex, e.g. `#f07143`, or normalized sRGB triples, e.g. `1 0.42 0.1`. Standard, physical and toon accept `color` (white), `emissive` (black) and `map` (a texture name). Standard and physical add `roughness` (0.5) and `metalness` (0). Physical adds `clearcoat` (0). Each coefficient is in [0, 1]. Physical also accepts `transmission` (0) and `opacity` (1) in [0, 1], `ior` (1.5) ≥ 1, nonnegative `thickness` (0), `envMapIntensity` and `emissiveIntensity` (both 1), booleans `transparent` and `wireframe` (false), and `side front|back|double` (front). Use transparent for alpha blending. Toon uses Three's toon lighting. The shader variant takes `shader` and `bind` instead.

```three
texture Grain { url "https://example.org/wood.png" }
material Oak standard { color #e6be92; map Grain; roughness 0.65 }
material Ink toon { color 0.12 0.35 1 }
```

The URL above is illustrative. Use a real CORS-enabled image URL or an image data URI. Relative URLs resolve from the preview HTML. The CLI bundles code and does not copy asset directories. A `texture` is an sRGB image asset loaded on first use and cached per mount. A failed load enters Effect's error channel as `AssetError` with `url` and `reason`. An environment image uses equirectangular reflection mapping. Declare a separate recipe for a diffuse map if using the same file for both purposes.

```vibe
import { Effect } from "effect"
import { loadTexture } from "threevibe"
export effect function inspect(url: string) {
  const texture = try loadTexture(url)
  const id = texture.uuid
  try Effect.try(() => texture.dispose())
  return id
}
```

Standalone `loadTexture` transfers ownership to its caller. Prefer a declarative texture for scene resources. See [porcelain.three](../examples/porcelain.three) for an effect that adds an application error to the inferred error channel.

## Shaders

```three
shader Flat {
  uniform tint vec3
  vertex `void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`
  fragment `void main() {
    gl_FragColor = vec4(tint, 1.0);
  }`
}
material Pink shader {
  shader Flat
  bind tint 1 0.2 0.55
}
```

Both backtick blocks require `void main()`. They contain literal GLSL for `THREE.ShaderMaterial`. Three supplies standard attributes and matrices. ThreeVibe injects the declared uniforms into both stages. Avoid redeclaring them. A `float` takes one number, `vec2`, `vec3` and `vec4` take two, three and four numbers respectively, and `sampler2D` takes a texture name. Each declared uniform requires exactly one binding per material. Unknown and duplicate bindings fail compilation. WebGL validates GLSL expressions, linking and driver compatibility at render time. See [Iris](../examples/shader.three) for a changing uniform.

The compiler ignores comments when checking entry points and uniform declarations. The emitted shader retains the original comments.

In a hook, `ctx.uniform(Pink, "tint", [1, 0.4, 0.5])` checks the exact tuple length. Pass a number for float and a mounted Three texture for sampler2D. `ctx.get(Pink)` is a ShaderMaterial. The same lookup preserves concrete geometry, camera, light and material variants.

## Objects and hierarchy

```three
geometry Ball sphere { radius 0.5 }
material Blue standard { color #5290eb }
mesh Left { geometry Ball; material Blue; pos -1 0 0; shadows true }
mesh Right { geometry Ball; material Blue; pos 1 0 0 }
group Pair { children Left Right; rot 0 0 0.4 }
```

`mesh` requires `geometry` and `material`. `group` requires a nonempty `children` list of meshes, instances, models, groups or lights. Both accept local `pos x y z`, XYZ Euler `rot x y z` and `scale x y z`. Defaults are zero position and rotation and unit scale. A zero scale component fails the check. Negative scale mirrors an axis. `shadows true` on a mesh or batch enables both casting and receiving. Also enable shadows on the light.

`instanced` adds a required positive integer `count` up to one million and a required `layout` function. The runtime reuses one scratch object. Before each call it resets position and rotation to zero, restores the initial Euler order and sets scale to one. It then copies the local matrix into the instance buffer. Avoid retaining the scratch object.

```three
import * as THREE from "three"
function row(i: number, item: THREE.Object3D) {
  item.position.x = (i - 3) * 1.2
}
geometry Bead sphere { radius 0.45 }
material Gold standard { color #ffba36 }
instanced Chain { geometry Bead; material Gold; count 7; layout row }
```

A `model` loads a glTF or GLB through GLTFLoader. Set `url` to a data URI or a browser-accessible URL. As for textures, external assets require hosting and appropriate CORS headers. Models accept mesh transforms and `shadows` applies to their descendants. Loading failures produce `AssetError`. The scope owns the returned group’s geometries, materials, textures and skeletons, including shared resources. Use `mount(scene, { loadModel })` to supply a custom async group loader.

The scope also closes sprite materials and textures nested in shader uniform arrays and plain objects. It releases each shared resource once, even if a later asset fails to load. Three.js retains ownership of the geometry shared by all sprites.

## Lights and cameras

All lights accept `color` (white) and nonnegative `intensity` (1). The units follow the corresponding Three.js class.

| Light | Additional fields |
| --- | --- |
| `ambient` | None |
| `hemisphere` | `ground` color and `pos` |
| `point` | `pos`, `shadows` |
| `directional` | `pos`, `target`, `shadows` |
| `spot` | `pos`, `target`, `shadows`, `angle` in (0, π/2], default π/3 |

Light positions default to the underlying Three.js constructor value. A target defaults to the local origin and is added to the light's parent. Give a spotlight a position distinct from its target.

```three
light Key spot { pos 3 6 4; target 0 0 0; angle 0.7; intensity 90; shadows true }
camera Lens perspective { fov 42; near 0.1; far 80; pos 2 3 7; lookAt 0 0 0; orbit true }
camera Plan orthographic { size 8; pos 0 8 0 }
```

Both cameras use `0 < near < far` (defaults 0.1 and 1000), `pos` (0 0 6), `lookAt` (origin) and `orbit` (false). Perspective uses vertical `fov` in degrees strictly between 0 and 180, default 45. Orthographic `size` is the positive vertical span, default 6. The width follows the viewport. Orbit controls attach to the renderer's canvas and close with the scope.

## Scene and animation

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

`camera` and a nonempty `roots` list are required. Add lights to `roots` or to a reachable group. `background` defaults to `#111827`. `fog Color near far` requires 0 ≤ near < far. `environment studio` uses RoomEnvironment and a prefiltered PMREM target. Alternatively supply a texture name. Without an environment or lights, use emissive or shader materials for visible surfaces.

Each `state Name number` declares mutable numeric state private to a mount. State requires at least one hook. Each event may appear once. All hooks have access to `ctx`. The frame hook receives delta and elapsed seconds. State declarations reserve `ctx`, `dt`, `t` and `hit`. `ctx.get(Name)` returns the mounted Three object. Getting an unreachable recipe fails at draw time. Use `ctx.own(disposable)` to register extra resources created by your own code. Reuse resources across frames. The preview updates orbit controls after the hook and then draws.

In the interactive preview, the browser’s reduced motion preference freezes the scene clock. The frame hook still runs with `dt` set to zero and `t` held at its last value, so orbit, keyboard and pointer input can still update the scene. Turning the preference off resumes from that time. Base animations on `dt` or `t` to respect this setting. Changes made on every frame regardless of time and independent timers can still produce motion. Fixed captures keep their original timing, and applications using `mount` control their own clocks.

### Picking and postprocessing

```three
geometry Ball sphere {}
material Pearl physical { transmission 0.25; ior 1.45; roughness 0.16 }
mesh Orb { geometry Ball; material Pearl }
camera Eye perspective {}
postprocess Glow { bloom 0.65 0.4 0.82; toneMapping aces; exposure 1.15 }
scene Demo {
  camera Eye
  environment studio
  roots Orb
  postprocess Glow
  state active 0
  on activate(Orb, "Toggle orb size") { active = 1 - active }
  on hover(hit) { ctx.get(Orb).rotation.y = hit.point.x }
  on leave() { ctx.get(Orb).rotation.y = 0 }
  on frame(dt, t) { ctx.get(Orb).scale.setScalar(1 + active * 0.2) }
}
```

Click and pointer movement raycast from canvas coordinates. Picking skips hidden objects, descendants of hidden objects and faces whose material has `visible = false`. Transparent materials remain pickable. The nearest visible intersection supplies `target` (the recipe), `name`, `object` (the intersected Three object), world-space `point`, `distance` and optional `uv`. The `on hover(hit)` hook runs on each movement over a hit. After a hit, `on leave()` runs once when the pointer misses all visible objects or leaves the canvas. Moving directly to another object sends a new hit. The scope removes all listeners on close.

Use `on activate(Orb, "Toggle orb size")` to share a single action between clicks on that target and a named preview button. Tab to the button and press Enter or Space. If a scene also declares `on click(hit)`, pointer clicks run that hook after any matching action. The preview only adds a button for scenes with an action and hides it during capture.

With `orbit true`, dragging more than 4 CSS pixels moves the camera without firing `on click`.

A postprocess recipe builds a RenderPass, optional UnrealBloomPass and OutputPass. Bloom takes nonnegative strength, radius and threshold. Tone mapping accepts `none`, `linear`, `reinhard`, `cineon`, `aces` (default) and `agx`. Exposure is nonnegative and defaults to 1. The view resizes its composer with the renderer and releases passes and buffers at scope close.

## TypeScript and Effect

After building `examples/studio.three`, a browser application can manage its own scope. This example draws one frame, reads back the image and closes the scope.

```ts
import { Effect } from "effect"
import { mount } from "threevibe"
import { Foundry } from "./.threevibe/js/examples/studio.three.js"

const png = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
  const view = yield* mount(Foundry)
  view.resize(1280, 800)
  view.draw(0, 0)
  return view.renderer.domElement.toDataURL()
})))
```

`mount` requires an Effect Scope and can fail with `AssetError`. It registers a resource set with `Effect.acquireRelease` before allocation. The returned view exposes `world`, `camera`, `renderer`, `get`, `own`, `resize` and `draw`. For scenes with `on activate`, use `view.action.label` and `view.action.run` to provide a button in your own interface. Keep that scope alive for the entire interactive session. Close it on unmount. `mount(recipe, { renderer, load })` accepts a renderer factory and an async texture loader. The scope owns their results. A custom factory should release anything it allocates internally if it fails before returning.

## Compiler and output

Run from an ESM project root with Node 26.15.1 or newer. `lower` prints Vibe source. `check` and `build` create temporary sibling `name.three.vibe` files with exclusive creation to preserve relative imports. The CLI removes its temporary files on exit. An existing sibling blocks compilation. For a file at `examples/x.three`, look under `.threevibe/` for the following outputs.

| Path | Contents |
| --- | --- |
| `vibe/examples/x.three.vibe` | Lowered module with relative Vibe imports |
| `js/examples/x.three.js` | ESM and adjacent source map and TypeScript declaration |
| `types/examples/x.three.d.vibe.ts` | Vibe's declaration sidecar |
| `preview/examples/x.html` | Self-contained JS preview with one canvas |

Multiple scenes get separate previews suffixed with the scene name. `render` writes PNGs by basename to `docs/evidence/`. For a nested `scene.three`, the PNG uses the parent directory name. Use distinct names to avoid overwriting captures.

Run `threevibe dev entry.three --port 4173` for loopback HTTP. The first scene opens at the printed URL. Saving any reachable module triggers a rebuild and an SSE reload or diagnostic overlay. Stop with Ctrl-C. Use `--static` to skip the server. For Vite or Rollup, import the default plugin factory from `threevibe/vite`, add `threevibe()` to plugins and import named recipes from relative `.three` paths. Run from the ESM project root. Vite runs the same checker and tracks transitive files.

The pure `lowerFile({fileName, source})` API in `threevibe/compiler` returns `{code, diagnostics, segments, scenes}`. Diagnostics contain 1-based `line`, `column`, `endLine`, `endColumn`, `message` and `code`. Invalid input yields empty code. Segments map copied spans between source and lowered text. The compatibility wrapper `lower` throws the first Diagnostic. Ordinary lines and hook bodies retain line numbers. Maps embed original source. Generated columns refer to lowered text. The project checker runs Vibe after lowering succeeds.

## Tested examples

<!-- smithers:examples -->
- The ThreeVibe and Vibe examples in the guides typecheck. The prompt command prints SKILL.md. [Test](https://github.com/roninjin10/threevibe/blob/main/test/guides.test.mjs#L18)
<!-- tests 2c1e4b155cdd4b2328bd10f0b9df2c28e90c1762aa47519235251b82a04d83d1 -->
<!-- /smithers:examples -->
