import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";

test("every ThreeVibe and Vibe example in the guides typechecks", (t) => {
  const dir = mkdtempSync("guides-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = [];
  for (const doc of ["README.md", "SKILL.md", "docs/language.md"]) {
    const text = readFileSync(doc, "utf8");
    for (const match of text.matchAll(
      /\x60{3}(?:three|vibe)\n([\s\S]*?)\x60{3}/g,
    )) {
      const file = dir + "/example" + files.length + ".three";
      writeFileSync(file, match[1]);
      files.push(file);
    }
  }
  assert.ok(files.length >= 10);
  const cmd = spawnSync(
    process.execPath,
    ["bin/threevibe.mjs", "check", ...files],
    { encoding: "utf8" },
  );
  assert.equal(cmd.status, 0, cmd.stderr);
  const prompt = spawnSync(process.execPath, ["bin/threevibe.mjs", "prompt"], {
    encoding: "utf8",
  });
  assert.equal(prompt.stdout, readFileSync("SKILL.md", "utf8"));
});
