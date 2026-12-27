/// <reference types="node" />
import {
  readFileSync as read,
  writeFileSync as write,
  mkdirSync,
  unlinkSync,
} from "node:fs";
import { resolve, relative, dirname, join, isAbsolute, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  lowerModule,
  imports,
  type LowerOutput,
  type Edges,
} from "./compiler.js";
const q = JSON.stringify;
type Input = LowerOutput & {
  file: string;
  source: string;
  stem: string;
  temp: string;
  js: string;
};
export function compileProject(
  files: string[],
  cmd: string,
  watch?: (file: string) => void,
  overrides = new Map<string, string>(),
) {
  const root = resolve(".threevibe");
  const graph = new Map<string, Input>();
  const errors: string[] = [];
  const modules = new Map<
    string,
    { edges: Edges; aliases: Map<string, string> }
  >();
  function visit(path: string): Input {
    const file = relative(".", resolve(path));
    if (
      !file.endsWith(".three") ||
      file.startsWith("..") ||
      file.startsWith(".threevibe/")
    )
      throw Error("Expected .three file inside current directory: " + file);
    const known = graph.get(file);
    if (known) return known;
    watch?.(resolve(file));
    const source = overrides.get(resolve(file)) ?? read(file, "utf8");
    const edges: Edges = new Map(),
      aliases = new Map<string, string>();
    modules.set(file, { edges, aliases });
    const result = lowerModule({ source, fileName: file }, edges);
    for (const d of result.diagnostics)
      errors.push(
        file + "(" + d.line + "," + d.column + "): " + d.code + " " + d.message,
      );
    const input = {
      ...result,
      file,
      source,
      stem: file.slice(0, -6),
      temp: file + ".vibe",
      js: join(root, "js", file + ".js"),
    };
    graph.set(file, input);
    for (const dep of imports(source)) {
      const child = visit(resolve(dirname(file), dep.path));
      for (const name of dep.names)
        aliases.set(name, child.file + "#" + dep.originals.get(name));
    }
    return input;
  }
  const entries = files.map(visit);
  if (errors.length) throw Error(errors.join("\n"));
  // Recipe identity includes its defining module, even through a local alias.
  const nodes = new Map<
    string,
    { children: string[]; scene: boolean; line: number; file: string }
  >();
  for (const [file, { edges, aliases }] of modules) {
    for (const [name, edge] of edges)
      nodes.set(file + "#" + name, {
        ...edge,
        file,
        children: edge.children.map(
          (child) => aliases.get(child) ?? file + "#" + child,
        ),
      });
  }
  const checked = new Set<string>();
  function walk(id: string, path: Set<string>, seen?: Set<string>) {
    const node = nodes.get(id);
    if (!node || (!seen && checked.has(id))) return;
    if (path.has(id) || seen?.has(id))
      throw Error(
        node.file +
          "(" +
          node.line +
          ",1): " +
          (path.has(id) ? "Cycle through " : "Multiple parents for ") +
          id,
      );
    path.add(id);
    seen?.add(id);
    for (const child of node.children) walk(child, path, seen);
    path.delete(id);
    checked.add(id);
  }
  for (const [id, node] of nodes)
    walk(id, new Set(), node.scene ? new Set() : undefined);
  const inputs = [...graph.values()];
  if (cmd === "lower") return entries;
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
  const created: string[] = [];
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
        ...(watch ? ["--listFiles"] : []),
        ...(cmd === "check" ? ["--noEmit"] : []),
      ],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    if (run.error) throw run.error;
    // Let Vibe resolve transitive helpers, including .js imports backed by
    // .ts files. Collect the source list even when type checking failed.
    let diagnostics = run.stdout;
    if (watch) {
      diagnostics = run.stdout
        .split(/\r?\n/)
        .filter((line) => {
          if (line.startsWith("bundled:///")) return false;
          if (!isAbsolute(line) || !/\.(?:[cm]?[jt]sx?|vibe)$/i.test(line))
            return true;
          const parts = relative(".", line).split(sep);
          if (
            parts[0] !== ".." &&
            parts[0] !== ".threevibe" &&
            !parts.includes("node_modules") &&
            !line.endsWith(".three.vibe") &&
            !/\.d\.[cm]?ts$/.test(line)
          )
            watch(line);
          return false;
        })
        .join("\n");
    }
    if (run.status !== 0)
      throw Error(
        (diagnostics + run.stderr).replaceAll(".three.vibe(", ".three("),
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
    map.sources = map.sources.map((s: string) =>
      s.replace(/\.three\.vibe$/, ".three"),
    );
    map.sourcesContent = [x.source];
    write(x.js + ".map", q(map));

    const lowered = join(root, "vibe", x.temp);
    mkdirSync(dirname(lowered), { recursive: true });
    write(lowered, x.code);
  }
  return entries;
}
