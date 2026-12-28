import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createInterface } from "node:readline";
import { Effect } from "effect";
import * as T from "three";
import { define, mount, AssetError } from "threevibe";
import { lowerFile } from "threevibe/compiler";
import threevibe from "threevibe/vite";

function fixture(t) {
  const dir = mkdtempSync("modules-");
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const entry = dir + "/main.three",
    middle = dir + "/objects.three",
    leaf = dir + "/shared.three";
  const shared =
    "geometry G box {}\nmaterial M physical { opacity 0.8; transparent true; side double }";
  writeFileSync(leaf, shared);
  writeFileSync(
    middle,
    'import { G as Box, M } from "./shared.three"\nmesh Subject { geometry Box; material M }',
  );
  writeFileSync(
    entry,
    'import { Subject } from "./objects.three"\ncamera Eye perspective {}\nscene Demo { camera Eye; roots Subject }',
  );
  return { dir, entry, middle, leaf, shared };
}
function run(...args) {
  return spawnSync(process.execPath, ["bin/threevibe.mjs", ...args], {
    encoding: "utf8",
  });
}
test("collect field, declaration and reference diagnostics with source ranges", () => {
  const result = lowerFile({
    source:
      "material X physical { opacity 2; ior 0; transmission -1 }\npostprocess P { bloom -1 1 1; toneMapping sepia }\nmesh B { material Missing; geometry Gone }",
  });
  assert.equal(result.diagnostics.length, 7);
  assert.equal(result.code, "");
  for (const d of result.diagnostics) {
    assert.ok(
      d.line >= 1 &&
        d.line === d.endLine &&
        d.column >= 1 &&
        d.endColumn > d.column &&
        d.code &&
        d.message,
    );
  }
  const ok = lowerFile({ source: "const n = 1\ngeometry G sphere {}" });
  assert.equal(ok.segments[0].source.length, 11);
});
test("malformed declarations recover before independent errors", () => {
  const result = lowerFile({
    source:
      "geometry A nonsense {}\ncamera C perspective { fov -1 }\nmaterial B toon { color #zzz }",
  });
  assert.deepEqual(
    result.diagnostics.map((x) => x.line),
    [1, 2, 3],
  );
});
test("static dev emits transitive Vibe, JS and typed sidecars", (t) => {
  const { entry, middle, leaf } = fixture(t);
  const r = run("dev", entry, "--static");
  assert.equal(r.status, 0, r.stderr);
  for (const file of [entry, middle, leaf]) {
    for (const [dir, ext] of [
      ["vibe", ".vibe"],
      ["js", ".js"],
      ["types", ".d.vibe.ts"],
    ])
      assert.ok(
        readFileSync(".threevibe/" + dir + "/" + file + ext, "utf8").length,
      );
  }
  assert.match(
    readFileSync(".threevibe/js/" + middle + ".js", "utf8"),
    /shared\.three\.js/,
  );
  writeFileSync(
    middle,
    'import { G } from "./shared.three"\nmesh Subject { geometry G; material G }',
  );
  const bad = run("check", entry);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /objects\.three\(2,.*error TS/);
});
test("typed imports narrow concrete instances and reject uniform mistakes on the author line", (t) => {
  const { entry, middle, leaf } = fixture(t);
  writeFileSync(
    leaf,
    "shader S { uniform clock float; uniform tint vec3; vertex `void main(){}`; fragment `void main(){}` }",
  );
  writeFileSync(
    middle,
    'import { S } from "./shared.three"\nmaterial Silk shader { shader S; bind clock 0; bind tint 1 1 1 }',
  );
  const src = [
    'import { Silk } from "./objects.three"',
    "camera Eye perspective {}",
    "light Key directional {}",
    "scene S { camera Eye; roots Key",
    "on frame(dt, t) {",
    "ctx.get(Eye).fov = 45",
    "ctx.get(Key).target.position.x = 1",
    "ctx.get(Silk).uniformsNeedUpdate = true",
    'ctx.uniform(Silk,"clock",t)',
    'ctx.uniform(Silk,"tint",[1,2,3])',
    "} }",
  ];
  writeFileSync(entry, src.join("\n"));
  const ok = run("build", entry);
  assert.equal(ok.status, 0, ok.stderr);
  src.splice(
    10,
    0,
    'ctx.uniform(Silk,"clok",t)',
    'ctx.uniform(Silk,"clock","hello")',
    'ctx.uniform(Silk,"tint",[1,2])',
    "ctx.get(Eye).left = 1",
    "ctx.get(Key).distance = 1",
  );
  writeFileSync(entry, src.join("\n"));
  const bad = run("check", entry);
  for (let i = 11; i <= 15; i++)
    assert.ok(bad.stderr.includes("main.three(" + i + ","), bad.stderr);
});
test("Vite hooks compile the current buffer and track transitive imports", (t) => {
  const { entry, middle, leaf } = fixture(t);
  const plugin = threevibe(),
    watched = [];
  const id = plugin.resolveId("./main.three", resolve(middle));
  assert.equal(id, resolve(entry));
  assert.equal(plugin.load("other.css"), undefined);
  const source = [
    plugin.load(id).replace("Demo", "Updated"),
    'import "./shared.three"',
    `export const example = 'from "./x.three.js"'`,
    'export const text = "//# sourceMappingURL=hello"',
  ].join("\n");
  const result = plugin.transform.call(
    { addWatchFile: (file) => watched.push(file) },
    source,
    id,
  );
  assert.match(result.code, /export const Updated/);
  assert.match(result.code, /from "\.\/objects\.three"/);
  assert.match(result.code, /import "\.\/shared\.three"/);
  assert.ok(result.code.includes('from "./x.three.js"'));
  assert.ok(result.code.includes("//# sourceMappingURL=hello"));
  assert.doesNotMatch(result.code, /^\s*\/\/# sourceMappingURL=/m);
  const parsed = spawnSync(
    process.execPath,
    ["--input-type=module", "--check"],
    {
      input: result.code,
      encoding: "utf8",
    },
  );
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.deepEqual(watched, [id, resolve(middle), resolve(leaf)]);
  assert.deepEqual(result.map.sources, [id]);
  assert.deepEqual(result.map.sourcesContent, [source]);
});
test("Vite tracks a helper that fails the initial type check", (t) => {
  const { dir, entry } = fixture(t);
  const helper = resolve(dir, "math.ts");
  writeFileSync(helper, 'export const n: number = "bad"');
  const source =
    'import { n } from "./math.js"\n' + readFileSync(entry, "utf8");
  const watched = new Set();
  assert.throws(
    () =>
      threevibe().transform.call(
        { addWatchFile: (file) => watched.add(file) },
        source,
        resolve(entry),
      ),
    /math\.ts/,
  );
  assert.ok(watched.has(helper));
});
test(
  "live server reports transitive edits, recovers, reloads and closes",
  { timeout: 45000 },
  async (t) => {
    const { dir, entry, leaf, shared } = fixture(t);
    writeFileSync(dir + "/math.ts", "export const n: number = 2");
    writeFileSync(dir + "/index.ts", 'export { n } from "./math.js"');
    writeFileSync(
      entry,
      'import { n } from "./index.js"\n' +
        readFileSync(entry, "utf8") +
        "\nexport const size: number = n",
    );
    const child = spawn(
      process.execPath,
      ["bin/threevibe.mjs", "dev", entry, "--port", "0"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    t.after(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    });
    let url;
    for await (const line of createInterface({ input: child.stdout }))
      if (line.startsWith("http:")) {
        url = line;
        break;
      }
    assert.ok(url);
    const initial = await (await fetch(url)).text();
    assert.match(initial, /EventSource/);
    assert.match(initial, /width=device-width/);
    const events = (await fetch(url + "/events")).body
      .pipeThrough(new TextDecoderStream())
      .getReader();
    async function next() {
      let text = "";
      while (!text.includes("data: ") || !text.endsWith("\n\n")) {
        const r = await events.read();
        assert.ok(!r.done);
        text += r.value;
      }
      return JSON.parse(text.split("data: ")[1]);
    }
    writeFileSync(leaf, shared.replace("0.8", "2"));
    assert.match((await next()).error, /opacity/);
    writeFileSync(leaf, shared.replace("0.8", "0.42"));
    assert.equal((await next()).reload, true);
    assert.notEqual(await (await fetch(url)).text(), initial);
    writeFileSync(dir + "/math.ts", "export const n: number = 3");
    assert.equal((await next()).reload, true);
    writeFileSync(dir + "/math.ts", 'export const n: number = "bad"');
    const { error } = await next();
    assert.match(error, /math\.ts/);
    assert.doesNotMatch(error, /bundled:\/|node_modules/);
    writeFileSync(dir + "/math.ts", "export const n: number = 4");
    assert.equal((await next()).reload, true);
    const exit = once(child, "exit");
    child.kill("SIGTERM");
    assert.deepEqual(await exit, [0, null]);
  },
);
test(
  "interrupting check removes temporary files and permits another run",
  { timeout: 45000, skip: process.platform === "win32" },
  async (t) => {
    const { leaf } = fixture(t);
    const child = spawn(
      process.execPath,
      ["bin/threevibe.mjs", "check", leaf],
      { detached: true, stdio: "ignore" },
    );
    const exit = once(child, "exit");
    const running = () => child.exitCode === null && child.signalCode === null;
    t.after(() => {
      if (running()) process.kill(-child.pid, "SIGKILL");
    });
    const sibling = leaf + ".vibe";
    while (running() && !existsSync(sibling)) await delay(5);
    assert.ok(existsSync(sibling), "check exited before it was interrupted");
    process.kill(-child.pid, "SIGINT");
    await exit;
    assert.equal(existsSync(sibling), false);
    assert.equal(
      existsSync(".threevibe/tsconfig-" + child.pid + ".json"),
      false,
    );
    const again = run("check", leaf);
    assert.equal(again.status, 0, again.stderr);
  },
);
const renderer = () => ({ shadowMap: {}, dispose() {} });
const camera = define("camera", "Eye", () => ({ kind: "perspective" }));
test("GLTFLoader reads the embedded octahedron and releases its buffers", async (t) => {
  if (!globalThis.ProgressEvent) {
    globalThis.ProgressEvent = class extends Event {};
    t.after(() => delete globalThis.ProgressEvent);
  }
  const url = readFileSync("examples/atelier/scene.three", "utf8").match(
    /url "([^"]+)"/,
  )[1];
  const hero = define("model", "Hero", () => ({ url, shadows: true }));
  const scene = define("scene", "S", () => ({ camera, roots: [hero] }));
  let count = 0;
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const view = yield* mount(scene, { renderer });
        const mesh = view.get(hero).children[0];
        assert.equal(mesh.geometry.attributes.position.count, 24);
        assert.ok(mesh.castShadow);
        for (const item of [mesh.material, mesh.geometry])
          item.addEventListener("dispose", () => count++);
      }),
    ),
  );
  assert.equal(count, 2);
});
for (const failure of [false, true])
  test(
    "model resources close once on " +
      (failure ? "a later loader failure" : "success"),
    async (t) => {
      const root = new T.Group(),
        nested = new T.Group(),
        map = new T.Texture(),
        material = new T.MeshStandardMaterial({ map }),
        spriteMap = new T.Texture(),
        sprite = new T.Sprite(new T.SpriteMaterial({ map: spriteMap })),
        nestedMap = new T.Texture(),
        geometry = new T.BoxGeometry();
      const data = { nested: [{ map: nestedMap }, map] };
      data.self = data;
      const shader = new T.ShaderMaterial({
        uniforms: { data: { value: data } },
      });
      root.add(nested);
      nested.add(
        new T.Mesh(geometry, [material, material]),
        new T.Mesh(geometry, material),
        new T.Mesh(geometry, shader),
        sprite,
      );
      const owned = [
        map,
        material,
        geometry,
        spriteMap,
        sprite.material,
        nestedMap,
        shader,
      ];
      const counts = new Map();
      for (const item of owned)
        item.addEventListener("dispose", () =>
          counts.set(item, (counts.get(item) ?? 0) + 1),
        );
      const shared = t.mock.method(sprite.geometry, "dispose");
      const roots = (failure ? ["good", "bad"] : ["good"]).map((url) =>
        define("model", url, () => ({ url })),
      );
      const scene = define("scene", "S", () => ({ camera, roots }));
      const mounted = Effect.scoped(
        mount(scene, {
          renderer,
          loadModel: async (url) => {
            if (url === "bad") throw Error("broken");
            return root;
          },
        }),
      );
      if (failure) {
        const result = await Effect.runPromise(Effect.flip(mounted));
        assert.ok(result instanceof AssetError);
        assert.equal(result.url, "bad");
      } else await Effect.runPromise(mounted);
      for (const item of owned) assert.equal(counts.get(item), 1, item.type);
      assert.equal(shared.mock.callCount(), 0);
    },
  );
test("cross-module aliases preserve ownership and cycle checks", (t) => {
  const { entry, middle, leaf } = fixture(t);
  writeFileSync(leaf, "light Lamp ambient {}");
  writeFileSync(
    middle,
    'import { Lamp as L } from "./shared.three"\ngroup Subject { children L }',
  );
  writeFileSync(
    entry,
    'import { Subject } from "./objects.three"\nimport {Lamp} from "./shared.three"\ncamera Eye perspective {}\nscene Demo { camera Eye; roots Subject Lamp }',
  );
  assert.match(run("check", entry).stderr, /Multiple parents/);
  writeFileSync(
    leaf,
    'import { Subject } from "./objects.three"\ngroup Lamp { children Subject }',
  );
  assert.match(run("check", entry).stderr, /Cycle through/);
});

test("Vite bundles a three-level scene graph", async (t) => {
  const { entry } = fixture(t);
  const { build } = await import("vite");
  const output = await build({
    logLevel: "error",
    configFile: false,
    plugins: [threevibe()],
    build: {
      write: false,
      minify: false,
      lib: { entry: resolve(entry), formats: ["es"] },
      rollupOptions: { external: ["threevibe"] },
    },
  });
  const [result] = Array.isArray(output) ? output : [output];
  assert.match(result.output[0].code, /Subject/);
  assert.match(result.output[0].code, /physical/);
  assert.doesNotMatch(result.output[0].code, /from ["']\.\/.*\.three/);
});
