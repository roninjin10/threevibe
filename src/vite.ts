import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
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
      const js = readFileSync(entry.js, "utf8")
        .replace(
          /(from\s*|import\s*)(["'])(\.\.?\/[^"'\n]+\.three)\.js\2/g,
          "$1$2$3$2",
        )
        .replace(/\/\/# sourceMappingURL=.*$/m, "");
      const map = JSON.parse(readFileSync(entry.js + ".map", "utf8"));
      map.sources = [id];
      return { code: js, map };
    },
  };
}
export default threevibe;
