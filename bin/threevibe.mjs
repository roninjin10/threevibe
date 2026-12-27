#!/usr/bin/env node
import {
  readFileSync as read,
  writeFileSync as write,
  mkdirSync,
} from "node:fs";
import { resolve, relative, basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { compileProject } from "../dist/project.js";
import { serve } from "./serve.mjs";
import { capture } from "./capture.mjs";

const home = dirname(fileURLToPath(import.meta.url)),
  q = JSON.stringify;
const [cmd, ...files] = process.argv.slice(2);
const usage =
  "threevibe check|lower|build|render file.three …  •  threevibe dev entry.three [--port 4173] [--static]  •  threevibe prompt";
const live = cmd === "dev" && !files.includes("--static");
let port = 4173;
if (cmd === "dev") {
  const i = files.indexOf("--port");
  if (i >= 0) port = Number(files.splice(i, 2)[1]);
  if (files.includes("--static")) files.splice(files.indexOf("--static"), 1);
}
async function compile(watch) {
  if (cmd === "prompt")
    return process.stdout.write(read(join(home, "../SKILL.md")));
  if (!cmd || cmd === "help" || cmd === "--help") return console.log(usage);
  if (
    !files.length ||
    !["check", "lower", "build", "dev", "render"].includes(cmd)
  )
    throw Error(usage);

  const root = resolve(".threevibe");
  const inputs = compileProject(files, cmd, watch);
  let first;
  for (const x of inputs) {
    if (cmd === "lower") {
      process.stdout.write(x.code);
      continue;
    }
    if (cmd === "check") continue;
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
        "<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>" +
          scene +
          "</title><style>body{margin:0;background:#111;color:white;color-scheme:dark}canvas{display:block;width:100vw;height:100vh;height:100dvh}</style><body><script>" +
          bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script") +
          "</script>",
      );
      first ??= html;
      console.log("preview", html);
      if (cmd === "render")
        await capture(
          html,
          join(
            "docs/evidence",
            (basename(id) === "scene" && dirname(id) !== "."
              ? basename(dirname(id))
              : basename(id)) + ".png",
          ),
        );
    }
  }
  return first;
}
async function main() {
  if (
    cmd === "dev" &&
    (files.length !== 1 || !Number.isInteger(port) || port < 0 || port > 65535)
  )
    throw Error(usage);
  if (live) await serve(port, compile);
  else await compile();
}
// Compilation is synchronous. Handling these signals defers termination until
// its finally block has removed the temporary files. serve() has its own.
if (!live)
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      if (!process.listenerCount(signal)) process.kill(process.pid, signal);
    });
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
