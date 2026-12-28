import test from "node:test";
import assert from "node:assert/strict";
import { imports, lex, lower, Diagnostic } from "../dist/compiler.js";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";

const compile = (source) => lower({ source, fileName: "scene.three" });
test("lexer preserves offsets and skips comments, quoted braces and regex", () => {
  const tokens = lex("/* x\n */ geometry A box { // hi\n width .5 }");
  assert.deepEqual(
    tokens.map((t) => t.value),
    ["geometry", "A", "box", "{", "width", ".5", "}"],
  );
  assert.equal(tokens[0].line, 2);
  assert.equal(tokens[0].start, 9);
});
test("imports and lowering agree on aliases after multiline trivia", () => {
  const source = [
    '/* import { Fake } from "./fake.three"',
    " */",
    'import { Sphere as Shape, Brass } from "./parts.three"',
    "mesh Orb { geometry Shape; material Brass }",
  ].join("\r\n");
  const deps = imports(source);
  assert.equal(deps.length, 1);
  assert.equal(deps[0].token.line, 3);
  assert.equal(deps[0].originals.get("Shape"), "Sphere");
  const { code } = compile(source);
  assert.match(code, /"\.\/parts\.three\.vibe"/);
  assert.match(code, /"\.\/fake\.three"/);
  assert.match(code, /export const Orb/);
});
test("Vibe stays byte identical including templates and nested scopes", () => {
  const code = [
    "const texture = 3",
    "const pattern = /[{]/",
    "const glsl = `",
    "mesh Fake { }",
    "`",
    "function f(){",
    '  const mesh = "}"',
    "}",
    "// scene Fake { }",
    "",
  ].join("\r\n");
  assert.equal(compile(code).code, code);
});
for (const expression of [
  "s && /[{]/.test(s)",
  "s || /[{]/.test(s)",
  "s ? /[{]/.test(s) : false",
  "{ /[{]/.test(s) }",
  "{ s; /[{]/.test(s) }",
  "{ if (s) {} /[{]/.test(s) }",
])
  test("regex does not hide the next declaration: " + expression, () => {
    const { code } = compile(
      "const has = (s: string) => " + expression + "\ngeometry G box {}",
    );
    assert.match(code, /export const G/);
  });
test("a closing brace in a regex does not end a hook", () => {
  const source = [
    "camera E perspective {}",
    "light L ambient {}",
    "scene S { camera E; roots L",
    "on click(hit) {",
    "  const closed = hit.name && /}/.test(hit.name)",
    "  console.log(closed)",
    "}",
    "}",
    "export const tail = 1",
  ].join("\n");
  const lines = compile(source).code.split("\n");
  assert.equal(lines[4], source.split("\n")[4]);
  assert.equal(lines[5], source.split("\n")[5]);
  assert.equal(lines[8], "export const tail = 1");
});
test("activation requires an entity and a nonempty button label", () => {
  const scene = (action) => compile([
    "camera Eye perspective {}",
    "light Key ambient {}",
    "scene Demo { camera Eye; roots Key",
    "on activate(" + action + ") {}",
    "}",
  ].join("\n"));
  assert.throws(() => scene('Eye, "Switch"'), /reference, got Eye/);
  assert.throws(() => scene('Key, "  "'), /quoted action label/);
});

test("lowering preserves declaration, frame and trailing line numbers", () => {
  const source = [
    "mesh Hero { geometry G; material M }",
    "geometry G box {",
    "width 1",
    "}",
    "material M standard {}",
    "camera Eye perspective {}",
    "scene Demo {",
    "camera Eye; roots Hero",
    "on frame(dt, t) {",
    "  ctx.get(Hero).rotation.x = t",
    "}",
    "}",
    "export const tail = 1",
  ].join("\n");
  const result = compile(source);
  const lines = result.code.split("\n");
  assert.deepEqual(result.scenes, ["Demo"]);
  assert.match(lines[0], /export const Hero/);
  assert.match(lines[1], /dimension\(1\)/);
  assert.equal(lines[9], source.split("\n")[9]);
  assert.equal(lines[12], "export const tail = 1");
  assert.equal(lines.length, 13);
});
const shader =
  "shader S { uniform tint vec3; vertex `void main(){}`; fragment `void main(){}` }";
for (const [source, line, re] of [
  ["geometry X sphere {\n radius -2 }", 2, /positive/],
  ["geometry X plane { width 0 }", 1, /positive/],
  ["geometry X box { width 1e999 }", 1, /finite/],
  ["material M standard { metalness 1.2 }", 1, /metalness/],
  ["material M physical { roughness -0.1 }", 1, /roughness/],
  ["material M toon { color #fg0abc }", 1, /RGB/],
  ["light X point { color 0 0 2 }", 1, /RGB/],
  ["camera Eye perspective { near 3; far 1 }", 1, /near < far/],
  ["camera Eye perspective { fov 180 }", 1, /fov/],
  ["camera Eye orthographic { fov 50 }", 1, /Unknown/],
  ["geometry X box { width 1; width 3 }", 1, /Duplicate/],
  ["geometry X box { width 1", 1, /end of input/],
  ["geometry X box {}\ngeometry X box {}", 2, /Duplicate/],
  ["mesh M {\n geometry Missing; material Bad }", 2, /geometry reference/],
  [
    "geometry G sphere {}\nmesh X { geometry G;\n material Absent }",
    3,
    /material reference/,
  ],
  ["group A { children B }\ngroup B { children A }", 1, /Cycle/],
  [
    shader + "\nmaterial X shader { shader S;\n bind tint 0.2 }",
    3,
    /expects vec3/,
  ],
  [shader + "\nmaterial X shader { shader S }", 2, /Missing binding/],
  [
    shader + "\nmaterial X shader { shader S; bind wrong 0 }",
    2,
    /Unknown uniform/,
  ],
  [
    "shader S { vertex `uniform float bad; void main(){}` }",
    1,
    /Declare uniforms/,
  ],
  ["instanced X { count 0 }", 1, /integer/],
  ["scene S { fog #aaaaaa 20 10 }", 1, /Fog/],
])
  test("diagnostic " + source.slice(-38), () => {
    assert.throws(
      () => compile(source),
      (e) => e instanceof Diagnostic && e.line === line && re.test(e.message),
    );
  });

function project(t) {
  const dir = mkdtempSync("fixture-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = dir + "/case.three";
  return (source, cmd = "check") => {
    writeFileSync(file, source);
    const p = spawnSync(process.execPath, ["bin/threevibe.mjs", cmd, file], {
      encoding: "utf8",
    });
    assert.equal(existsSync(file + ".vibe"), false);
    return { ...p, file };
  };
}
test("Vibe emits JS, sidecar and original source map and resolves a sibling TS file", (t) => {
  const run = project(t);
  const probe = run("export const ok = 1");
  const dir = probe.file.split("/")[0];
  writeFileSync(dir + "/math.ts", "export const n: number = 2");
  const source =
    'import {n} from "./math.js"\ngeometry G box { width 1 }\nexport const value: number = n';
  const { status, stderr, file } = run(source, "build");
  assert.equal(status, 0, stderr);
  assert.match(
    readFileSync(".threevibe/types/" + file + ".d.vibe.ts", "utf8"),
    /value/,
  );
  const map = JSON.parse(
    readFileSync(".threevibe/js/" + file + ".js.map", "utf8"),
  );
  assert.ok(map.sources[0].endsWith(file));
  assert.equal(map.sourcesContent[0], source);
});
for (const [label, source, line] of [
  [
    "brand",
    "export brand Positive = number where (n) => n > 0\nexport const bad: Positive = -1",
    2,
  ],
  [
    "typed failure",
    'error Bad { why: string }\nexport effect function broken(): number!never {\n  throw new Bad({why:"oops"})\n}',
    3,
  ],
  [
    "frame",
    "camera E perspective {}\nlight L ambient {}\nscene S { camera E; roots L\non frame(dt, t) {\n ctx.get(L).missing = t\n}\n}",
    5,
  ],
  [
    "factory",
    "function wrong(){return 42}\ngeometry G custom { make wrong }",
    2,
  ],
])
  test("real vibe rejects " + label + " and maps its line", (t) => {
    const r = project(t)(source);
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes("case.three(" + line + ","), r.stderr);
    assert.match(r.stderr, /error (TS|EK)/);
  });
