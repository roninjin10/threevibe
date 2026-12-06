#!/usr/bin/env node
import {
  readFileSync as read,
  writeFileSync as write,
  mkdirSync,
  unlinkSync,
} from "node:fs";
import { resolve, relative, basename, dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { lower } from "../dist/compiler.js";
import { capture } from "./capture.mjs";

const home = dirname(fileURLToPath(import.meta.url)),
  q = JSON.stringify;
const [cmd, ...files] = process.argv.slice(2);
const usage =
  "threevibe check|lower|build|dev|render file.three …  •  threevibe prompt";
async function compile() {
  if (cmd === "prompt")
    return process.stdout.write(read(join(home, "../SKILL.md")));
  if (!cmd || cmd === "help" || cmd === "--help") return console.log(usage);
  if (
    !files.length ||
    !["check", "lower", "build", "dev", "render"].includes(cmd)
  )
    throw Error(usage);
  const root = resolve(".threevibe");
  const inputs = files.map((path) => {
    const file = relative(".", resolve(path));
    if (
      !file.endsWith(".three") ||
      file.startsWith("..") ||
      file.startsWith(".threevibe/")
    )
      throw Error("Expected .three file inside current directory");
    const source = read(file, "utf8"),
      result = lower({ source, fileName: file });
    const stem = file.slice(0, -6);
    return {
      ...result,
      file,
      source,
      stem,
      temp: file + ".vibe",
      js: join(root, "js", file + ".js"),
    };
  });
  if (cmd === "lower") {
    for (const input of inputs) process.stdout.write(input.code);
    return;
  }
  mkdirSync(root, { recursive: true });
  const project = join(root, "tsconfig-" + process.pid + ".json");
  write(
    project,
    q({
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        strict: true,
        rootDir: "..",
        outDir: "js",
        sourceMap: true,
        skipLibCheck: true,
        noEmitOnError: true,
        allowArbitraryExtensions: true,
        rewriteRelativeImportExtensions: true,
        declaration: true,
        types: [],
      },
      vibe: { sidecarDir: "types" },
      files: inputs.map((x) => "../" + x.temp),
    }),
  );
  const created = [];
  try {
    for (const x of inputs) {
      write(x.temp, x.code, { flag: "wx" });
      created.push(x.temp);
    }
    const vibe = join(
      dirname(fileURLToPath(import.meta.resolve("vibelang/package.json"))),
      "bin/vibelang",
    );
    const run = spawnSync(
      vibe,
      [
        "-p",
        project,
        "--pretty",
        "false",
        ...(cmd === "check" ? ["--noEmit"] : []),
      ],
      { encoding: "utf8" },
    );
    if (run.error) throw run.error;
    if (run.status !== 0)
      throw Error(
        (run.stdout + run.stderr).replaceAll(".three.vibe(", ".three("),
      );
  } finally {
    for (const file of created) unlinkSync(file);
    unlinkSync(project);
  }
  for (const x of inputs) {
    if (cmd === "check") {
      console.log("checked", x.file);
      continue;
    }
    const map = JSON.parse(read(x.js + ".map", "utf8"));
    map.sources = map.sources.map((s) => s.replace(/\.three\.vibe$/, ".three"));
    map.sourcesContent = [x.source];
    write(x.js + ".map", q(map));
    console.log(relative(".", x.js));
    if (!x.scenes.length && cmd !== "build")
      throw Error("No scene in " + x.file);
    for (const scene of x.scenes) {
      const id = x.stem + (x.scenes.length > 1 ? "-" + scene : "");
      const html = join(root, "preview", id + ".html");
      mkdirSync(dirname(html), { recursive: true });
      const bundle = await build({
        stdin: {
          contents:
            "import {preview} from " +
            q(join(home, "preview.mjs")) +
            ";import {" +
            scene +
            " as spec} from " +
            q(x.js) +
            ";preview(spec)",
          resolveDir: process.cwd(),
        },
        bundle: true,
        format: "iife",
        platform: "browser",
        write: false,
        minify: true,
      });
      write(
        html,
        "<!doctype html><meta charset=utf-8><title>" +
          scene +
          "</title><style>body{margin:0;background:#111;color:white}canvas{display:block;width:100vw;height:100vh}</style><body><script>" +
          bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script") +
          "</script>",
      );
      console.log("preview", html);
      if (cmd === "render")
        await capture(html, join("docs/evidence", basename(id) + ".png"));
    }
  }
}
compile().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
