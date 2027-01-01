import assert from "node:assert/strict";
import test from "node:test";
import { lowerFile } from "../dist/compiler.js";

// One distinct literal shape per supported type. Lamp is a real declaration
// but is incompatible with every uniform, including a texture sampler.
const sample = {
  float: "-2.5e-3",
  vec2: "1 .25",
  vec3: "0 -1 2",
  vec4: ".1 .2 .3 1",
  sampler2D: "Paper",
};
const values = [...Object.values(sample), "Lamp", undefined];
const fields = Object.keys(sample).flatMap((type) =>
  values.map((value) => ({ type, value, valid: value === sample[type] })),
);
const stages = "vertex `void main(){}`; fragment `void main(){}`";

test("forward shader references match both bindings by name and report each bad field", () => {
  let cases = 0;
  for (const u of fields) {
    for (const v of fields) {
      // Reverse binding order. Leave a blank line for an omitted field so
      // the other binding's location never changes.
      const source = [
        "material Paint shader {",
        "  shader Palette",
        v.value === undefined ? "" : "  bind v " + v.value,
        u.value === undefined ? "" : "  bind u " + u.value,
        "}",
        `shader Palette { uniform u ${u.type}; uniform v ${v.type}; ${stages} }`,
        'texture Paper { url "paper.png" }',
        "light Lamp ambient {}",
      ].join("\n");
      const expected = [];
      if (!v.valid) expected.push(v.value === undefined ? 1 : 3);
      if (!u.valid) expected.push(u.value === undefined ? 1 : 4);
      const { diagnostics, code } = lowerFile({ source });
      assert.deepEqual(
        diagnostics.map((d) => d.line).sort(),
        expected.sort(),
        source,
      );
      assert.equal(code.length > 0, u.valid && v.valid, source);
      cases++;
    }
  }
  assert.equal(cases, (5 * 7) ** 2);
});

test("binding errors retain their source ranges and stay local to each material", () => {
  const source = [
    `shader Ink { uniform uv vec2; uniform image sampler2D; ${stages} }`,
    'texture Paper { url "paper.png" }',
    "material First shader { shader Ink",
    "  bind uv 1",
    "  bind uv 1 2",
    "  bind image Paper",
    "}",
    "material Second shader { shader Ink",
    "  bind uv 3 4",
    "  bind typo Paper",
    "}",
  ].join("\r\n");
  const { diagnostics, code } = lowerFile({ source });
  assert.equal(code, "");
  assert.deepEqual(
    diagnostics
      .map((d) => [d.line, d.column, d.endColumn, d.message])
      .sort(([a], [b]) => a - b),
    [
      [4, 11, 12, "uv expects vec2"],
      [5, 3, 7, "Duplicate binding uv"],
      [8, 1, 9, "Missing binding image"],
      [10, 13, 18, "Unknown uniform typo"],
    ],
  );
});
