import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { imports } from "./compiler.js";
import { compileProject } from "./project.js";

export function threevibe() {
  return {
    name: "threevibe",
    enforce: "pre" as const,
    resolveId(id: string, importer?: string) {
      if (id.endsWith(".three") && (id.startsWith(".") || id.startsWith("/")))
        return resolve(importer ? dirname(importer) : ".", id);
    },
    load(id: string) {
      if (id.endsWith(".three")) return readFileSync(id, "utf8");
    },
    transform(
      this: { addWatchFile(path: string): void },
      code: string,
      id: string,
    ) {
      if (!id.endsWith(".three")) return;
      const [entry] = compileProject(
        [id],
        "build",
        (file) => this.addWatchFile(file),
        new Map([[resolve(id), code]]),
      );
      let js = readFileSync(entry.js, "utf8").replace(
        /(?:^|\r?\n)[ \t]*\/\/# sourceMappingURL=[^\r\n]*\r?\n?$/,
        "",
      );
      // Work backwards so each token still addresses its original span.
      for (const { token, path } of imports(js, ".three.js").reverse())
        js =
          js.slice(0, token.start + 1) +
          path.slice(0, -".js".length) +
          js.slice(token.end - 1);
      const map = JSON.parse(readFileSync(entry.js + ".map", "utf8"));
      map.sources = [id];
      return { code: js, map };
    },
  };
}
export default threevibe;
