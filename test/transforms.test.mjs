import { test } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import * as T from "three";
import { mount, define } from "../dist/runtime.js";

// Replay one case: TRANSFORM_SEED=7 node --test test/transforms.test.mjs
const seeds = process.env.TRANSFORM_SEED
  ? [Number(process.env.TRANSFORM_SEED)]
  : Array.from({ length: 24 }, (_, i) => i + 1);
const kinds = ["group", "mesh", "directional", "instanced", "spot"];
const probes = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];

// mulberry32
const generator = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
  return ((n ^ (n >>> 14)) >>> 0) / 2 ** 32;
};
function plan(seed) {
  const random = generator(seed);
  const triple = (lo, hi) => [0, 0, 0].map(() => lo + (hi - lo) * random());
  const pick = (items) => items[Math.floor(random() * items.length)];
  // Omitted fields exercise defaults and the reset between instances.
  const transform = () => ({
    ...(random() < 0.7 && { pos: triple(-5, 5) }),
    ...(random() < 0.7 && { rot: triple(-Math.PI, Math.PI) }),
    ...(random() < 0.7 && {
      scale: triple(0.5, 1.5).map((n) => (random() < 0.2 ? -n : n)),
    }),
  });
  const nodes = [];
  const groups = [];
  for (let i = 0; i < 15; i++) {
    const kind = kinds[i % kinds.length];
    const node = { name: "n" + i, kind, local: transform() };
    node.parent = groups.length && random() < 0.8 ? pick(groups) : -1;
    if (kind === "group") groups.push(i);
    if (kind === "instanced") node.items = [0, 1, 2, 3].map(transform);
    if (kind === "directional" || kind === "spot") {
      node.local.pos = triple(-5, 5); // Three gives these lights a nonzero default
      if (random() < 0.7) node.target = triple(-5, 5);
    }
    nodes.push(node);
  }
  const [x, y] = triple(-4, 4);
  const eye = { pos: [x, y, 6 + 4 * random()], lookAt: triple(-1, 1) };
  return { nodes, groups, eye, pick };
}
const childrenOf = (nodes, parent) =>
  nodes.flatMap((node, i) => (node.parent === parent ? [i] : []));

function build(nodes, eye, extra) {
  const geometry = define("geometry", "Box", () => ({ kind: "box" }));
  const material = define("material", "Matte", () => ({ kind: "standard" }));
  const recipes = nodes.map(({ name, kind, local, target, items }, i) => {
    if (kind === "group")
      return define("group", name, () => {
        const children = childrenOf(nodes, i);
        if (extra?.host === i) children.push(extra.child);
        return { ...local, children: children.map((c) => recipes[c]) };
      });
    if (kind === "mesh")
      return define("mesh", name, () => ({ ...local, geometry, material }));
    if (kind !== "instanced")
      return define("light", name, () => ({ ...local, kind, target }));
    const layout = (k, object) => {
      const { pos, rot, scale } = items[k];
      if (pos) object.position.set(...pos);
      if (rot) object.rotation.set(...rot);
      if (scale) object.scale.set(...scale);
    };
    const count = items.length;
    return define("instanced", name, () => ({
      ...local, geometry, material, count, layout,
    }));
  });
  const camera = define("camera", "Eye", () => ({ kind: "perspective", ...eye }));
  const roots = childrenOf(nodes, -1).map((i) => recipes[i]);
  return { recipes, spec: define("scene", "World", () => ({ camera, roots })) };
}
// Node has no WebGL, but mount must own a renderer. This placeholder satisfies
// that ownership only: it cannot draw, and no assertion depends on it.
const renderer = () => ({ shadowMap: {}, dispose() {} });
const inspect = (spec, check) =>
  Effect.runPromise(Effect.scoped(Effect.map(mount(spec, { renderer }), check)));

// Oracle: scale, turn about Z, Y, then X, and translate, without Three's math.
function place({ pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1] }, point) {
  let [x, y, z] = point.map((n, i) => n * scale[i]);
  const [ca, cb, cc] = rot.map(Math.cos);
  const [sa, sb, sc] = rot.map(Math.sin);
  [x, y] = [x * cc - y * sc, x * sc + y * cc];
  [x, z] = [x * cb + z * sb, z * cb - x * sb];
  [y, z] = [y * ca - z * sa, y * sa + z * ca];
  return [x + pos[0], y + pos[1], z + pos[2]];
}
function toWorld(nodes, i, point) {
  for (; i >= 0; i = nodes[i].parent) point = place(nodes[i].local, point);
  return point;
}
function close(actual, expected, label, tolerance = 1e-9) {
  const got = actual.toArray();
  assert.ok(
    got.every((n, i) => Math.abs(n - expected[i]) <= tolerance),
    `${label}: got [${got}], expected [${expected}]`,
  );
}
function property(name, check) {
  test(name, async () => {
    for (const seed of seeds) {
      const data = plan(seed);
      try {
        await check(data);
      } catch (cause) {
        const { nodes, eye } = data;
        throw new Error(
          `${cause.message}\nreplay: TRANSFORM_SEED=${seed} node --test ` +
            `test/transforms.test.mjs\n${JSON.stringify({ nodes, eye })}`,
          { cause },
        );
      }
    }
  });
}

property("mounted hierarchies match an independent transform oracle", ({ nodes, eye }) => {
  const { recipes, spec } = build(nodes, eye);
  return inspect(spec, (view) => {
    view.world.updateMatrixWorld(true);
    const names = (object) => object.children.map((c) => c.name).filter(Boolean);
    const declared = (i) => childrenOf(nodes, i).map((c) => nodes[c].name);
    assert.deepEqual(names(view.world), declared(-1));
    nodes.forEach((node, i) => {
      const object = view.get(recipes[i]);
      if (node.kind === "group") assert.deepEqual(names(object), declared(i));
      for (const p of probes) {
        const actual = new T.Vector3(...p).applyMatrix4(object.matrixWorld);
        close(actual, toWorld(nodes, i, p), node.name);
      }
      if (object.target) {
        // A light aims at a point in its parent's space, not its own.
        const aim = toWorld(nodes, node.parent, node.target ?? [0, 0, 0]);
        const actual = new T.Vector3().setFromMatrixPosition(object.target.matrixWorld);
        close(actual, aim, node.name + " target");
      }
      node.items?.forEach((item, k) => {
        const matrix = new T.Matrix4();
        object.getMatrixAt(k, matrix);
        for (const p of probes) {
          const actual = new T.Vector3(...p).applyMatrix4(matrix);
          actual.applyMatrix4(object.matrixWorld);
          // Instance matrices are stored as float32.
          close(actual, toWorld(nodes, i, place(item, p)), `${node.name}[${k}]`, 1e-4);
        }
      });
    });
  });
});

property("an extra parent edge or cycle is rejected by name", async ({ nodes, groups, eye, pick }) => {
  for (const host of groups)
    for (const child of [host, pick([...nodes.keys()])]) {
      const { spec } = build(nodes, eye, { host, child });
      const message = new RegExp(`Multiple parents for ${nodes[child].name}$`);
      await assert.rejects(inspect(spec, () => {}), message, `edge ${host} -> ${child}`);
    }
});

property("both cameras look straight at their target with a level horizon", async ({ eye }) => {
  const distance = Math.hypot(...eye.pos.map((n, i) => n - eye.lookAt[i]));
  for (const kind of ["perspective", "orthographic"])
    await inspect(build([], { ...eye, kind }).spec, ({ camera }) => {
      camera.updateMatrixWorld();
      const seen = new T.Vector3(...eye.lookAt).applyMatrix4(camera.matrixWorldInverse);
      close(seen, [0, 0, -distance], kind);
      const axis = (i) => new T.Vector3().setFromMatrixColumn(camera.matrixWorld, i);
      assert.ok(Math.abs(axis(0).y) < 1e-9, kind + " horizon is tilted");
      assert.ok(axis(1).y > 0, kind + " is upside down");
    });
});
