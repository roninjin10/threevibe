import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";

const { values } = parseArgs({ options: { check: { type: "boolean" } } });
const files = [
  "examples/atelier/materials.three",
  "examples/atelier/scene.three",
  "examples/field.three",
  "examples/orbit.three",
  "examples/porcelain.three",
  "examples/shader.three",
  "examples/studio.three",
];
const inputs = files.map((fileName) => ({
  fileName,
  source: readFileSync(fileName, "utf8").replaceAll("\r\n", "\n"),
}));

const cpu = process.cpuUsage();
const start = performance.now();
const { lower, Diagnostic } = await import("threevibe/compiler");
const run = () => inputs.map((input) => lower(input));
const first = run();
const firstMs = performance.now() - start;
const { user, system } = process.cpuUsage(cpu);

for (const [i, { code, diagnostics }] of first.entries()) {
  assert.deepEqual(diagnostics, [], files[i]);
  assert.ok(code.trim() && code !== inputs[i].source, files[i]);
}
const digest = (results) => hash("sha256", JSON.stringify(results));
const outputSha256 = digest(first);
// Verify the generated code and source mappings against the reference output.
assert.equal(
  outputSha256,
  "2de4796812b588fad71d0a900059c0b1523dd1e0c87b9df1ca9dfe2744ad698e",
);

// Check the diagnostic separately so it does not enter the timing corpus.
const fileName = "camera.three";
const source = "camera Eye perspective { near 3; far 1 }";
assert.throws(
  () => lower({ fileName, source }),
  (error) =>
    error instanceof Diagnostic &&
    error.file === fileName &&
    error.line === 1 &&
    /Camera requires near < far/.test(error.message),
  fileName,
);

const report = {
  benchmark: "threevibe/compiler",
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  files,
  inputSha256: digest(inputs),
  outputSha256,
  rejected: fileName,
};
if (!values.check) Object.assign(report, measure());
console.log(JSON.stringify(report));

function measure() {
  const warmups = 15;
  for (let i = 0; i < warmups; i++) assert.equal(digest(run()), outputSha256);
  const samplesMs = Array.from({ length: 31 }, () => {
    const before = performance.now();
    const results = run();
    const elapsed = performance.now() - before;
    assert.equal(digest(results), outputSha256);
    return elapsed;
  });
  const sorted = samplesMs.toSorted((a, b) => a - b);
  return {
    firstMs,
    firstCpuMs: (user + system) / 1000,
    warmups,
    medianMs: sorted[Math.floor(sorted.length / 2)],
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    samplesMs,
  };
}
