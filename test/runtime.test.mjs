import test from "node:test";
import assert from "node:assert/strict";
import { Effect, Exit } from "effect";
import * as T from "three";
import {
  mount,
  define,
  loadTexture,
  dimension,
  unit,
  fov,
  AssetError,
} from "../dist/runtime.js";

test("JS callers pass through real Vibe refinements", () => {
  assert.equal(dimension(0.1), 0.1);
  for (const f of [() => dimension(0), () => unit(1.01), () => fov(180)])
    assert.throws(f, RangeError);
});
function fixture(failure = false) {
  const disposed = [];
  function track(x, name) {
    x.addEventListener("dispose", () => disposed.push(name));
    return x;
  }
  const renderer = () => ({
    shadowMap: {},
    dispose: () => disposed.push("renderer"),
    render() {},
    setSize() {},
  });
  const camera = define("camera", "Eye", () => ({ kind: "perspective" }));
  const texture = define("texture", "Map", () => ({ url: "wood.png" }));
  const geometry = define("geometry", "G", () => ({
    kind: "custom",
    make: () => track(new T.BoxGeometry(), "geometry"),
  }));
  const surface = define("material", "Wood", () => ({
    kind: "standard",
    map: texture,
  }));
  const mesh = define("mesh", "M", () => ({ geometry, material: surface }));
  const other = define("mesh", "Copy", () => ({ geometry, material: surface }));
  const missing = define("texture", "Gone", () => ({ url: "missing.png" }));
  const broken = define("material", "Broken", () => ({
    kind: "toon",
    map: missing,
  }));
  const third = define("mesh", "Third", () => ({ geometry, material: broken }));
  const spec = define("scene", "Demo", () => ({
    camera,
    roots: failure ? [mesh, other, third] : [mesh, other],
    frame: (ctx) => {
      let n = 0;
      return () => {
        ctx.get(mesh).rotation.x = ++n;
      };
    },
  }));
  const options = {
    renderer,
    load: async (url) => {
      if (url === "missing.png") throw Error("404");
      return track(new T.Texture(), "texture");
    },
  };
  return { spec, options, disposed, mesh, other, track };
}
for (const kind of ["perspective", "orthographic"]) {
  test(kind + " checks clipping planes before rendering direct recipes", async () => {
    for (const planes of [
      { near: 0 },
      { far: 0.1 },
      { near: 1001 },
      { near: 2, far: 1 },
      { near: NaN },
      { far: Infinity },
    ]) {
      const { spec, options, disposed } = fixture();
      const scene = define("scene", "InvalidPlanes", () => ({
        ...spec.read(),
        camera: define("camera", "Eye", () => ({ kind, ...planes })),
      }));
      await assert.rejects(
        Effect.runPromise(Effect.scoped(mount(scene, options))),
        /0 < near < far/,
      );
      assert.deepEqual(disposed, ["renderer"]);
    }
  });
}
test("mount shares GPU resources, isolates state and releases in reverse order", async () => {
  const { spec, options, disposed, mesh, other, track } = fixture();
  for (let i = 0; i < 2; i++) {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const view = yield* mount(spec, options);
          const a = view.get(mesh),
            b = view.get(other);
          assert.equal(a.geometry, b.geometry);
          assert.equal(a.material, b.material);
          track(a.material, "material");
          view.own(view.own(track(new T.WebGLRenderTarget(4, 4), "target")));
          view.resize(800, 400);
          assert.equal(view.camera.aspect, 2);
          view.draw(0, 0);
          assert.equal(a.rotation.x, 1);
          view.draw(1, 1);
          assert.equal(a.rotation.x, 2);
          assert.deepEqual(disposed, []);
        }),
      ),
    );
    assert.deepEqual(disposed.splice(0), [
      "target",
      "material",
      "texture",
      "geometry",
      "renderer",
    ]);
  }
});
test("texture rejection is typed, and partial mount closes material and geometry", async (t) => {
  const { spec, options, disposed } = fixture(true);
  const dispose = t.mock.method(T.MeshStandardMaterial.prototype, "dispose");
  const error = await Effect.runPromise(
    Effect.flip(Effect.scoped(mount(spec, options))),
  );
  assert.ok(error instanceof AssetError);
  assert.equal(error.url, "missing.png");
  assert.match(error.reason, /404/);
  assert.equal(dispose.mock.callCount(), 1);
  assert.deepEqual(disposed, ["texture", "geometry", "renderer"]);
});
test("a render defect also releases the scope", async () => {
  const { spec, options, disposed } = fixture();
  const exit = await Effect.runPromiseExit(
    Effect.scoped(
      Effect.gen(function* () {
        const view = yield* mount(spec, options);
        view.renderer.render = () => {
          throw Error("context lost");
        };
        view.draw(0, 0);
      }),
    ),
  );
  assert.ok(Exit.isFailure(exit));
  assert.deepEqual(disposed, ["texture", "geometry", "renderer"]);
});

test("a frame defect stops rendering and releases the scope", async () => {
  const { spec, options, disposed } = fixture();
  const calls = [];
  const scene = define("scene", "ThrowingFrame", () => ({
    ...spec.read(),
    frame: () => () => {
      calls.push("frame");
      throw Error("frame failed");
    },
  }));
  const exit = await Effect.runPromiseExit(
    Effect.scoped(
      Effect.gen(function* () {
        const view = yield* mount(scene, options);
        view.renderer.render = () => calls.push("render");
        view.draw(0, 0);
      }),
    ),
  );
  assert.ok(Exit.isFailure(exit));
  assert.deepEqual(calls, ["frame"]);
  assert.deepEqual(disposed, ["texture", "geometry", "renderer"]);
});

test("define defers recipe evaluation and reads current values each time", () => {
  let reads = 0;
  const geometry = define("geometry", "Box", () => ({
    kind: "box",
    width: dimension(++reads),
  }));
  assert.equal(reads, 0);
  assert.equal(geometry.read().width, 1);
  assert.equal(geometry.read().width, 2);
});

test("instance layouts start with fresh transforms on the same scratch object", async () => {
  const { spec, options, mesh } = fixture();
  let first;
  const batch = define("instanced", "Batch", () => ({
    ...mesh.read(),
    count: 2,
    layout(index, item) {
      if (!index) {
        first = item;
        item.position.setScalar(3);
        item.scale.setScalar(2);
        item.rotation.set(0.9, 0.2, 0.1, "ZYX");
      } else {
        assert.equal(item, first);
        item.rotation.set(0.3, 0.4, 0.5);
      }
    },
  }));
  const scene = define("scene", "Instances", () => ({
    camera: spec.read().camera,
    roots: [batch],
  }));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const view = yield* mount(scene, options);
        const actual = new T.Matrix4(),
          expected = new T.Object3D();
        view.get(batch).getMatrixAt(1, actual);
        expected.rotation.set(0.3, 0.4, 0.5);
        expected.updateMatrix();
        assert.deepEqual(
          actual.elements,
          expected.matrix.elements.map(Math.fround),
        );
      }),
    ),
  );
});

test("click and hover skip hidden ancestors and the hidden material of a face", async () => {
  const { spec, options, mesh, other } = fixture();
  const canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({
    left: 10,
    top: 5,
    width: 100,
    height: 100,
  });
  const front = define("mesh", "Front", () => ({
    ...mesh.read(),
    pos: [0, 0, 2],
    material: define("material", "Clear", () => ({
      kind: "physical",
      transparent: true,
      opacity: 0.2,
    })),
  }));
  const group = define("group", "Group", () => ({ children: [front] }));
  const hits = [];
  const scene = define("scene", "Picking", () => ({
    camera: spec.read().camera,
    roots: [group, other],
    events: () => ({
      click: (hit) => hits.push(["click", hit.target]),
      hover: (hit) => hits.push(["hover", hit.target]),
    }),
  }));
  function pick(expected) {
    for (const type of ["click", "pointermove"])
      canvas.dispatchEvent(
        Object.assign(new Event(type), { clientX: 60, clientY: 55 }),
      );
    assert.deepEqual(
      hits.splice(0),
      expected
        ? [
            ["click", expected],
            ["hover", expected],
          ]
        : [],
    );
  }
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const view = yield* mount(scene, {
          ...options,
          renderer: () => ({ ...options.renderer(), domElement: canvas }),
        });
        const box = view.get(front);
        pick(front);
        view.get(group).visible = false;
        pick(other);
        view.get(group).visible = true;
        box.material.visible = false;
        pick(other);
        box.material.visible = true;
        const frontFace = view.own(new T.MeshBasicMaterial({ visible: false }));
        box.material = Array(6).fill(box.material);
        box.material[4] = frontFace; // Positive Z faces the camera.
        pick(other);
        view.get(other).visible = false;
        pick();
        frontFace.visible = true;
        pick(front);
      }),
    ),
  );
  pick();
});

test("frame hooks update the mounted shader uniform before each render", async () => {
  const camera = define("camera", "Eye", () => ({ kind: "perspective" }));
  const shader = define("shader", "Pulse", () => ({
    vertex: "void main() {}",
    fragment: "void main() {}",
    uniforms: { clock: "float" },
  }));
  const material = define("material", "Animated", () => ({
    kind: "shader",
    shader,
    bindings: { clock: 0 },
  }));
  const geometry = define("geometry", "Box", () => ({ kind: "box" }));
  const mesh = define("mesh", "Mesh", () => ({ geometry, material }));
  const scene = define("scene", "Scene", () => ({
    camera,
    roots: [mesh],
    frame: (ctx) => (_dt, time) => ctx.uniform(material, "clock", time),
  }));
  const seen = [];
  const renderer = () => ({
    shadowMap: {},
    dispose() {},
    setSize() {},
    render(root) {
      root.traverse((node) => {
        if (node.isMesh) seen.push(node.material.uniforms.clock.value);
      });
    },
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const view = yield* mount(scene, { renderer });
        assert.equal(view.get(mesh).material.uniforms.clock.value, 0);
        view.draw(0.25, 1.5);
        view.draw(0.5, 2);
        assert.deepEqual(seen, [1.5, 2]);
      }),
    ),
  );
});
