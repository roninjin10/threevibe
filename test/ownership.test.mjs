import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { lowerFile, lowerModule } from "../dist/compiler.js";
import { compileProject } from "../dist/project.js";

const names = ["A", "B", "C"];
const subsets = Array.from({ length: 8 }, (_, mask) =>
  names.filter((_, i) => mask & (1 << i)),
);
const rootSets = subsets.slice(1);

function* graphs() {
  for (const A of subsets)
    for (const B of subsets)
      for (const C of subsets) yield { A, B, C };
}

// A simple cycle uses at most three edges. A shortest path from any root
// to a reachable vertex uses at most two. Expand those layers directly.
function model(graph) {
  const step = (layer) => layer.flatMap((name) => graph[name]);
  const cyclic = names.filter((n) => {
    const one = graph[n];
    const two = step(one);
    return [...one, ...two, ...step(two)].includes(n);
  });
  function conflicts(roots) {
    const children = step(roots);
    const reachable = new Set([...roots, ...children, ...step(children)]);
    // Count incoming edges in this scene only, including its own root edges.
    const incoming = [...roots, ...step([...reachable])];
    return names.filter((n) => incoming.indexOf(n) !== incoming.lastIndexOf(n));
  }
  return { cyclic, conflicts };
}

const entity = (name, children) =>
  children.length
    ? `group ${name} { children ${children.join(" ")} }`
    : `light ${name} ambient {}`;
const camera = "camera Eye perspective {}";
const scene = (name, roots) =>
  `scene ${name} { camera Eye; roots ${roots.join(" ")} }`;

test("local ownership for all three-entity graphs and nonempty root sets", () => {
  let cases = 0;
  for (const graph of graphs()) {
    const { cyclic, conflicts } = model(graph);
    const entities = names.map((name) => entity(name, graph[name]));
    for (const roots of rootSets) {
      const source = [...entities, camera, scene("World", roots)].join("\n");
      const { code, diagnostics, scenes } = lowerFile({ source });
      const offenders = cyclic.length ? cyclic : conflicts(roots);
      if (offenders.length) {
        const reason = cyclic.length
          ? "Cycle through "
          : "Multiple parents for ";
        assert.equal(code, "", source);
        assert.ok(
          diagnostics.some(({ line, message }) => {
            const name = names[line - 1];
            return offenders.includes(name) && message === reason + name;
          }),
          source,
        );
      } else {
        assert.deepEqual(diagnostics, [], source);
        assert.deepEqual(scenes, ["World"], source);
        assert.ok(code.length, source);
      }
      cases++;
    }
  }
  assert.equal(cases, 512 * 7);
});

// Each module exports the same spelling. Only the defining file distinguishes
// recipes, and the same recipe can be reached through several local aliases.
const importItem = (name, alias) =>
  `import { Item as ${alias} } from "./${name}.three"`;
function project(graph, first, second) {
  const files = new Map();
  for (const name of names) {
    const children = graph[name];
    files.set(
      resolve(name + ".three"),
      [
        ...children.map((n) => importItem(n, "Child" + n)),
        entity(
          "Item",
          children.map((n) => "Child" + n),
        ),
      ].join("\n"),
    );
  }
  files.set(
    resolve("main.three"),
    [
      ...names.map((n) => importItem(n, n)),
      camera,
      scene("One", first),
      scene("Two", second),
    ].join("\n"),
  );
  return compileProject(["main.three"], "lower", undefined, files);
}

test("aliased recipes have independent owners in every pair of scenes on three-node DAGs", () => {
  let cases = 0;
  for (const graph of graphs()) {
    const { cyclic, conflicts } = model(graph);
    if (cyclic.length) continue;
    for (const first of rootSets) {
      for (const second of rootSets) {
        const run = () => project(graph, first, second);
        const context = JSON.stringify({ graph, first, second });
        const shared = [...conflicts(first), ...conflicts(second)];
        if (shared.length) {
          assert.throws(
            run,
            (e) =>
              shared.some((n) =>
                e.message.endsWith(`Multiple parents for ${n}.three#Item`),
              ),
            context,
          );
        } else {
          assert.deepEqual(run()[0].scenes, ["One", "Two"], context);
        }
        cases++;
      }
    }
  }
  assert.equal(cases, 25 * 7 * 7);
});

test("repeated root and child entries count even with a single parent", () => {
  const leaf = entity("Lamp", []);
  for (const lines of [
    [leaf, camera, scene("World", ["Lamp", "Lamp"])],
    [leaf, entity("Rig", ["Lamp", "Lamp"]), camera, scene("World", ["Rig"])],
  ]) {
    const { diagnostics } = lowerFile({ source: lines.join("\n") });
    assert.deepEqual(
      diagnostics.map(({ line, message }) => [line, message]),
      [[1, "Multiple parents for Lamp"]],
    );
  }
});

test("shared resources and activation targets do not add ownership edges", () => {
  const source = [
    "geometry Ball sphere {}",
    "material Glass physical {}",
    "mesh Left { geometry Ball; material Glass }",
    "mesh Right { geometry Ball; material Glass }",
    "group Pair { children Right Left }",
    camera,
    "scene World { camera Eye; roots Pair",
    '  on activate(Left, "Select left") {}',
    "}",
  ].join("\n");
  const edges = new Map();
  const { diagnostics } = lowerModule({ source }, edges);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(edges.get("World").children, ["Pair"]);
  assert.deepEqual(edges.get("Pair").children, ["Right", "Left"]);
  assert.deepEqual(edges.get("Left").children, []);
  assert.deepEqual(edges.get("Right").children, []);
});

test("side-effect imports distinguish module cycles from unreachable recipe cycles", () => {
  const files = new Map([
    [
      resolve("main.three"),
      [
        'import "./rig.three"',
        "light Key point {}",
        camera,
        scene("World", ["Key"]),
      ].join("\n"),
    ],
    [
      resolve("rig.three"),
      [
        'import { Stand } from "./parts.three"',
        "light Lamp ambient {}",
        "group Fill { children Stand }",
      ].join("\n"),
    ],
  ]);
  const run = (target) => {
    files.set(
      resolve("parts.three"),
      `import { ${target} as Bulb } from "./rig.three"\ngroup Stand { children Bulb }`,
    );
    return compileProject(["main.three"], "lower", undefined, files);
  };
  assert.deepEqual(run("Lamp")[0].scenes, ["World"]);
  assert.throws(
    () => run("Fill"),
    /Cycle through (rig\.three#Fill|parts\.three#Stand)/,
  );
});
