import { test } from "node:test";
import assert from "node:assert/strict";
import { lower } from "../dist/compiler.js";
import { Effect } from "effect";
import * as T from "three";
import { mount, define } from "../dist/runtime.js";

const source = (s) => lower({ source: s }).code;
test("scene graph rejects diamond ownership and accepts independent mounts", () => {
  const prefix =
    "light L point {}\ngroup A { children L }\ngroup B { children L }\ncamera C perspective {}\n";
  assert.throws(
    () => source(prefix + "scene S { camera C; roots A B }"),
    /Multiple parents/,
  );
  assert.match(
    source(
      prefix + "scene S { camera C; roots A }\nscene R { camera C; roots B }",
    ),
    /export const R/,
  );
});
test("sampler bindings require a declared texture and remain lazy", () => {
  const prefix =
    "shader T { uniform ink sampler2D; vertex `void main() {}`; fragment `void main() {}` }\nmaterial M shader { shader T; bind ink Paper }\n";
  assert.throws(
    () => source(prefix + "geometry Paper box {}"),
    /texture reference/,
  );
  assert.match(
    source(prefix + 'texture Paper { url "https://example.org/paper.png" }'),
    /"ink":Paper/,
  );
});
test("camera planes and reserved context identifiers", () => {
  assert.throws(
    () => source("camera C perspective { far 0.01 }"),
    /near < far/,
  );
  assert.throws(() => source("scene S { state dt 0 }"), /Reserved frame/);
  assert.throws(
    () => source("shader S { uniform gl_Color vec3 }"),
    /Invalid GLSL/,
  );
});
test("all built-in geometries and light variants construct real Three objects", async () => {
  const renderer = () => ({ shadowMap: {}, setSize() {}, dispose() {} });
  const kinds = [
    "box",
    "sphere",
    "plane",
    "torus",
    "torusKnot",
    "cylinder",
    "cone",
    "icosahedron",
  ];
  const material = define("material", "M", () => ({ kind: "toon" }));
  const meshes = kinds.map((kind) =>
    define("mesh", kind, () => ({
      material,
      geometry: define("geometry", kind, () => ({ kind })),
    })),
  );
  const lights = ["spot", "directional", "hemisphere", "point", "ambient"].map(
    (kind) => define("light", kind, () => ({ kind })),
  );
  const camera = define("camera", "Eye", () => ({
    kind: "orthographic",
    size: 4,
  }));
  const spec = define("scene", "All", () => ({
    camera,
    roots: [...meshes, ...lights],
  }));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const view = yield* mount(spec, { renderer });
        view.resize(400, 200);
        assert.equal(view.camera.left, -4);
        for (const m of meshes)
          assert.ok(view.get(m).geometry instanceof T.BufferGeometry);
        for (const l of lights) assert.ok(view.get(l) instanceof T.Light);
      }),
    ),
  );
});
