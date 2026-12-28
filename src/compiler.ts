// A declaration starts on its own line. Keep offsets into the original module
// so arbitrary Vibe code and frame bodies never need to be reprinted.
type Token = { value: string; line: number; start: number; end: number };
export class Diagnostic extends Error {
  constructor(
    public file: string,
    public line: number,
    message: string,
  ) {
    super(file + ":" + line + ": " + message);
  }
}
// A slash after a value (including a postfix ++ or --) means division.
// Prefix and binary operators, and keywords like throw, expect an expression.
function canStartRegex(tokens: Token[]) {
  const previous = tokens.at(-1)?.value;
  if (!previous || /^[=><+*/%~^!([{&|?:,;}-]$/.test(previous)) return true;
  return (
    tokens.at(-2)?.value !== "." &&
    /^(?:return|throw|case|typeof|instanceof|in|of|void|delete|yield|await|default|new|do|else)$/.test(
      previous,
    )
  );
}
export function lex(source: string) {
  const tokens: Token[] = [];
  const re =
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|\s+|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60|[A-Za-z_$][\w$]*|#[\da-zA-Z]+|\+\+|--|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|./giy;
  let line = 1,
    m;
  while ((m = re.exec(source))) {
    const value = m[0],
      start = m.index;
    if (!/^(?:\s|\/\/|\/\*)/.test(value)) {
      // Skip regex literals in expression position. Braces in a brand's
      // regular expression must not change the enclosing declaration depth.
      if (value === "/" && canStartRegex(tokens)) {
        const literal = source
          .slice(start)
          .match(/^\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/[\\\r\n])+\/[a-z]*/i);
        if (literal) {
          re.lastIndex = start + literal[0].length;
          tokens.push({ value: literal[0], line, start, end: re.lastIndex });
          continue;
        }
      }
      tokens.push({ value, line, start, end: re.lastIndex });
    }
    for (let j = value.indexOf("\n"); j >= 0; j = value.indexOf("\n", j + 1))
      line++;
  }
  return tokens;
}
const variants: Record<string, Record<string, string>> = {
  geometry: {
    box: "width height depth",
    plane: "width height segments",
    sphere: "radius segments",
    torus: "radius tube segments",
    torusKnot: "radius tube segments",
    cylinder: "radius top height segments",
    cone: "radius height segments",
    icosahedron: "radius detail",
    custom: "make",
  },
  material: {
    standard: "color emissive map roughness metalness",
    physical:
      "color emissive map roughness metalness clearcoat transmission ior thickness opacity transparent wireframe envMapIntensity emissiveIntensity side",
    toon: "color emissive map",
    shader: "shader bind",
  },
  camera: {
    perspective: "pos lookAt near far fov orbit",
    orthographic: "pos lookAt near far size orbit",
  },
  light: {
    ambient: "color intensity",
    hemisphere: "color ground intensity pos",
    point: "color intensity pos shadows",
    directional: "color intensity pos target shadows",
    spot: "color intensity pos target angle shadows",
  },
};
const transform = "pos rot scale shadows";
const fields: Record<string, string> = {
  mesh: "geometry material " + transform,
  instanced: "geometry material count layout " + transform,
  group: "children pos rot scale",
  texture: "url",
  shader: "uniform vertex fragment",
  model: "url " + transform,
  postprocess: "bloom toneMapping exposure",
  scene: "postprocess camera roots background environment fog state on",
};
const id = /^[a-zA-Z_$][\w$]*$/;
const forms = new Set([...Object.keys(fields), ...Object.keys(variants)]);
const q = (s: unknown) => JSON.stringify(s);
type Decl = {
  name: string;
  type: string;
  kind: string;
  line: number;
  leading: string;
  terminated: boolean;
  props: Map<string, string>;
  refs: { key: string; name: string; line: number }[];
  uniforms: Map<string, string>;
  bindings: Map<string, Token[]>;
};
const entities = ["mesh", "instanced", "group", "light", "model"];

export type LowerInput = { source: string; fileName?: string };
export type LowerDiagnostic = {
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  message: string;
  code: string;
};
type Span = { line: number; column: number; length: number };
export type Segment = { source: Span; lowered: Span };
export type LowerOutput = {
  code: string;
  diagnostics: LowerDiagnostic[];
  segments: Segment[];
  scenes: string[];
};

export function lower(input: LowerInput) {
  const output = lowerFile(input);
  const first = output.diagnostics[0];
  if (first)
    throw new Diagnostic(
      input.fileName ?? "input.three",
      first.line,
      first.message,
    );
  return output;
}

// Only static relative imports are rewritten. Comments and GLSL are opaque to lex.
export function imports(
  source: string,
  extension: ".three" | ".three.js" = ".three",
) {
  return importsFromTokens(lex(source), extension);
}
function importsFromTokens(ts: Token[], extension = ".three") {
  const result: {
    path: string;
    names: string[];
    originals: Map<string, string>;
    token: Token;
  }[] = [];
  for (let i = 0; i < ts.length; i++) {
    if (ts[i].value !== "import") continue;
    let j = i + 1;
    const names: string[] = [],
      originals = new Map<string, string>();
    if (ts[j]?.value === "{") {
      j++;
      while (j < ts.length && ts[j].value !== "}") {
        if (ts[j].value !== ",") {
          const original = ts[j].value;
          if (ts[j + 1]?.value === "as") j += 2;
          if (ts[j]) {
            names.push(ts[j].value);
            originals.set(ts[j].value, original);
          }
        }
        j++;
      }
      if (ts[++j]?.value !== "from") continue;
      j++;
    }
    const token = ts[j];
    if (!token || !/^["']\.\.?\/[^"'\n]+["']$/.test(token.value)) continue;
    const path = token.value.slice(1, -1);
    if (path.endsWith(extension))
      result.push({ path, names, originals, token });
  }
  return result;
}
export type Edges = Map<
  string,
  { line: number; scene: boolean; children: string[] }
>;
export function lowerFile(input: LowerInput): LowerOutput {
  return lowerModule(input, new Map());
}
export function lowerModule(
  { source, fileName = "input.three" }: LowerInput,
  edges: Edges,
): LowerOutput {
  const tokens = lex(source);
  const deps = importsFromTokens(tokens);
  const imported = new Set(deps.flatMap((d) => d.names));
  let rewritten = source;
  for (const { token } of deps.reverse())
    rewritten =
      rewritten.slice(0, token.end - 1) +
      ".vibe" +
      rewritten.slice(token.end - 1);
  const copied: { start: number; end: number }[] = [];
  const original = source.split("\n");
  const out = rewritten.split("\n"),
    decls = new Map<string, Decl>();
  const diagnostics: LowerDiagnostic[] = [];
  const starts = [0];
  for (const line of original) starts.push(starts.at(-1)! + line.length + 1);
  let current: Token | undefined;
  function report(line: number, message: string, token = current) {
    const t =
      token?.line === line ? token : tokens.find((t) => t.line === line);
    const column = t ? t.start - starts[line - 1] + 1 : 1;
    const endLine = line + (t?.value.split("\n").length ?? 1) - 1;
    diagnostics.push({
      line,
      column,
      endLine,
      endColumn: t ? t.end - starts[endLine - 1] + 1 : column + 1,
      message,
      code: "TV001",
    });
  }
  function recover(error: unknown) {
    if (!(error instanceof Diagnostic)) throw error;
  }
  let i = 0,
    depth = 0;
  const fail = (line: number, msg: string): never => {
    report(line, msg);
    throw new Diagnostic(fileName, line, msg);
  };
  const peek = () => tokens[i]?.value;
  function take() {
    return tokens[i++] ?? fail(out.length, "Unexpected end of input");
  }
  function expect(s: string) {
    const t = tokens[i] ?? fail(out.length, "Unexpected end of input");
    if (t.value === s) i++;
    if (t.value !== s) fail(t.line, "Expected " + s + ", got " + t.value);
  }
  function name() {
    const t = tokens[i] ?? fail(out.length, "Unexpected end of input");
    if (!id.test(t.value)) fail(t.line, "Expected identifier");
    i++;
    return t.value;
  }
  function number(t: Token) {
    const n = Number(t.value);
    if (!Number.isFinite(n)) fail(t.line, "Expected finite number");
    return n;
  }
  function rgb(a: Token[]) {
    if (a.length === 1 && /^#[a-f0-9]{6}$/i.test(a[0].value))
      return q(a[0].value);
    if (a.length !== 3 || a.some((t) => number(t) < 0 || number(t) > 1))
      fail(a[0].line, "Expected #rrggbb or three RGB channels in [0, 1]");
    return q(a.map(number));
  }
  while (i < tokens.length) {
    const start = tokens[i],
      offset = start.value === "export" ? 1 : 0,
      type = tokens[i + offset]?.value,
      next = tokens[i + offset + 1];
    if (
      depth ||
      !forms.has(type) ||
      next?.line !== start.line ||
      (!id.test(next.value) && next.value !== "{") ||
      next.value === "in" ||
      next.value === "instanceof" ||
      (["as", "satisfies"].includes(next.value) &&
        tokens[i + offset + (variants[type] ? 3 : 2)]?.value !== "{") ||
      tokens[i - 1]?.line === start.line
    ) {
      const t = take();
      if (["{", "(", "["].includes(t.value)) depth++;
      if (["}", ")", "]"].includes(t.value)) depth = Math.max(0, depth - 1);
      continue;
    }
    current = start;
    try {
      i += offset + 1;
      const n = name(),
        kind = variants[type] ? name() : "",
        line = start.line;
      if (n === "__tv") fail(line, "__tv is reserved for the runtime import");
      if (decls.has(n)) fail(line, "Duplicate declaration " + n);
      if (variants[type] && !Object.hasOwn(variants[type], kind))
        fail(line, "Unknown " + type + " " + kind);
      const allowed = (variants[type]?.[kind] ?? fields[type]).split(" ");
      const d: Decl = {
        name: n,
        type,
        kind,
        line,
        leading: source.slice(starts[line - 1], start.start),
        terminated: false,
        props: new Map(),
        refs: [],
        uniforms: new Map(),
        bindings: new Map(),
      };
      decls.set(n, d);
      expect("{");
      const state = new Map<string, number>(),
        numeric = new Map<string, number>();
      const hooks = new Map<
        string,
        { start: Token; end: Token; signature: string }
      >();
      while (peek() !== "}") {
        if (peek() === ";") {
          i++;
          continue;
        }
        if (!tokens[i]) fail(out.length, "Unexpected end of input");
        if (
          tokens[i].line > tokens[i - 1].line &&
          forms.has(peek()) &&
          tokens[i + (variants[peek()] ? 3 : 2)]?.value === "{"
        )
          fail(tokens[i].line, "Missing closing brace");
        current = tokens[i];
        try {
          const key = take(),
            k = key.value,
            L = key.line;
          if (!allowed.includes(k))
            fail(
              L,
              "Unknown " +
                type +
                " field " +
                k +
                " (expected " +
                allowed.join(", ") +
                ")",
            );
          if (d.props.has(k)) fail(L, "Duplicate field " + k);
          if (k === "on") {
            const event = name();
            if (!["frame", "click", "hover", "leave", "activate"].includes(event))
              fail(L, "Unknown event " + event);
            if (hooks.has(event)) fail(L, "Duplicate event " + event);
            expect("(");
            let signature = "()";
            if (event === "activate") {
              const target = name();
              d.refs.push({ key: event, name: target, line: L });
              expect(",");
              const label = take().value;
              if (!/^"[^"]+"$/.test(label) || !label.slice(1, -1).trim())
                fail(L, "Expected a quoted action label");
              signature = "{target:" + target + ",label:" + label + ",run:()";
            } else if (event === "frame") {
              expect("dt");
              expect(",");
              expect("t");
              signature = "(dt,t)";
            } else if (event !== "leave") {
              expect("hit");
              signature = "(hit)";
            }
            expect(")");
            expect("{");
            const open = tokens[i - 1];
            let balance = 1;
            while (balance) {
              const v = take().value;
              if (v === "{") balance++;
              if (v === "}") balance--;
            }
            hooks.set(event, { start: open, end: tokens[i - 1], signature });
            continue;
          }
          const a: Token[] = [];
          while (
            i < tokens.length &&
            tokens[i].line === L &&
            peek() !== "}" &&
            peek() !== ";"
          )
            a.push(take());
          if (!a.length) fail(L, "Missing value for " + k);
          const arity = (len: number) => {
            if (a.length !== len) fail(L, k + " expects " + len + " value(s)");
          };
          const ident = (t: Token) =>
            id.test(t.value)
              ? t.value
              : fail(L, "Expected identifier for " + k);
          const ref = (t: Token) => {
            d.refs.push({ key: k, name: ident(t), line: L });
            return t.value;
          };
          const v = a[0].value;
          let code: string;
          if (["uniform", "bind", "state"].includes(k)) {
            const keyName = ident(a[0]);
            if (keyName === "__proto__") fail(L, "Reserved name __proto__");
            if (a.length < 2) fail(L, "Missing " + k + " value");
            if (k === "uniform") {
              if (!/^[A-Za-z_]\w*$/.test(keyName) || keyName.startsWith("gl_"))
                fail(L, "Invalid GLSL uniform " + keyName);
              arity(2);
              if (
                !["float", "vec2", "vec3", "vec4", "sampler2D"].includes(
                  a[1].value,
                )
              )
                fail(L, "Unsupported uniform type");
              if (d.uniforms.has(keyName))
                fail(L, "Duplicate uniform " + keyName);
              d.uniforms.set(keyName, a[1].value);
            } else if (k === "state") {
              arity(2);
              if (["ctx", "dt", "t", "hit"].includes(keyName))
                fail(L, "Reserved frame name " + keyName);
              if (state.has(keyName)) fail(L, "Duplicate state " + keyName);
              state.set(keyName, number(a[1]));
            } else {
              if (d.bindings.has(keyName))
                fail(L, "Duplicate binding " + keyName);
              d.bindings.set(keyName, a.slice(1));
            }
            continue;
          } else if (["background", "color", "ground", "emissive"].includes(k))
            code = rgb(a);
          else if (k === "bloom") {
            arity(3);
            const values = a.map(number);
            if (values.some((x) => x < 0))
              fail(L, "Bloom parameters must be non-negative");
            code = q(values);
          } else if (k === "fog") {
            if (a.length !== 3 && a.length !== 5)
              fail(L, "Expected fog color near far");
            const [near, far] = a.slice(-2).map(number);
            if (near < 0 || near >= far)
              fail(L, "Fog requires 0 <= near < far");
            code = "[" + rgb(a.slice(0, -2)) + "," + near + "," + far + "]";
          } else if (["pos", "rot", "scale", "target", "lookAt"].includes(k)) {
            arity(3);
            const values = a.map(number);
            if (k === "scale" && values.includes(0))
              fail(L, "Scale cannot be zero");
            code = q(values);
          } else if (k === "roots" || k === "children")
            code = "[" + a.map(ref).join(",") + "]";
          else {
            arity(1);
            if (k === "side" || k === "toneMapping") {
              if (
                !(
                  k === "side"
                    ? ["front", "back", "double"]
                    : ["none", "linear", "reinhard", "cineon", "aces", "agx"]
                ).includes(v)
              )
                fail(L, "Invalid " + k);
              code = q(v);
            } else if (k === "environment" && v === "studio") code = q(v);
            else if (
              [
                "postprocess",
                "geometry",
                "material",
                "camera",
                "shader",
                "map",
                "environment",
              ].includes(k)
            )
              code = ref(a[0]);
            else if (k === "make" || k === "layout") code = ident(a[0]);
            else if (
              ["shadows", "orbit", "transparent", "wireframe"].includes(k)
            ) {
              if (!["true", "false"].includes(v)) fail(L, "Expected boolean");
              code = v;
            } else if (k === "url") {
              if (!/^"[^"]+"$/.test(v)) fail(L, "Expected quoted URL");
              code = v;
            } else if (k === "vertex" || k === "fragment") {
              const glsl = v.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, " ");
              if (
                !/^\x60[\s\S]*\x60$/.test(v) ||
                !/\bvoid\s+main\s*\(/.test(glsl)
              )
                fail(L, "Expected backtick GLSL block with void main()");
              if (/\buniform\s+/.test(glsl))
                fail(L, "Declare uniforms on the shader, outside GLSL");
              code = q(v.slice(1, -1));
            } else {
              const x = number(a[0]);
              numeric.set(k, x);
              code = String(x);
              if (
                [
                  "roughness",
                  "metalness",
                  "clearcoat",
                  "opacity",
                  "transmission",
                ].includes(k)
              ) {
                if (x < 0 || x > 1) fail(L, k + " must be in [0, 1]");
                code = "__tv.unit(" + x + ")";
              } else if (k === "ior") {
                if (x < 1) fail(L, "ior must be >= 1");
                code = "__tv.ior(" + x + ")";
              } else if (k === "fov") {
                if (x <= 0 || x >= 180) fail(L, "Expected 0 < fov < 180");
                code = "__tv.fov(" + x + ")";
              } else if (["count", "segments", "detail"].includes(k)) {
                const [min, max] =
                  k === "detail"
                    ? [0, 32]
                    : k === "segments"
                      ? [3, 1024]
                      : [1, 1000000];
                if (!Number.isInteger(x) || x < min || x > max)
                  fail(
                    L,
                    k + " must be an integer in [" + min + ", " + max + "]",
                  );
              } else if (
                [
                  "intensity",
                  "angle",
                  "thickness",
                  "emissiveIntensity",
                  "envMapIntensity",
                  "exposure",
                ].includes(k)
              ) {
                if (x < 0 || (k === "angle" && (x === 0 || x > Math.PI / 2)))
                  fail(L, "Invalid " + k);
              } else {
                if (x <= 0) fail(L, k + " must be positive");
                code = "__tv.dimension(" + x + ")";
              }
            }
          }
          d.props.set(k, code);
        } catch (e) {
          recover(e);
          while (
            tokens[i]?.line === current.line &&
            ![";", "}"].includes(peek())
          )
            i++;
        }
      }
      current = start;
      const end = take();
      d.terminated = peek() === ";";
      if (d.terminated) take();
      if (tokens[i]?.line === tokens[i - 1].line)
        fail(end.line, "Place the next declaration on a new line");
      // Keep trivia outside the declaration, even if a comment crosses lines.
      out.fill("", line - 1, end.line);
      out[end.line - 1] = original[end.line - 1].slice(
        end.end - starts[end.line - 1],
      );
      if (d.leading) copied.push({ start: starts[line - 1], end: start.start });
      if (kind) d.props.set("kind", q(kind));
      const required: Record<string, string> = {
        mesh: "geometry material",
        instanced: "geometry material count layout",
        group: "children",
        scene: "camera roots",
        model: "url",
        texture: "url",
        shader: "vertex fragment",
      };
      for (const field of (
        required[type] ??
        (kind === "custom" ? "make" : kind === "shader" ? "shader" : "")
      )
        .split(" ")
        .filter(Boolean)) {
        if (!d.props.has(field)) report(line, n + " needs " + field);
      }
      if (type === "camera") {
        const plane = (k: string, f: number) => numeric.get(k) ?? f;
        if (plane("near", 0.1) >= plane("far", 1000))
          report(line, "Camera requires near < far");
      }
      if (state.size && !hooks.size)
        report(line, "state needs an event handler");
      if (hooks.size) {
        let body =
          "(ctx)=>{" +
          [...state].map(([k, v]) => "let " + k + "=" + v + ";").join("") +
          "return {";
        let cursor = line;
        for (const [event, { start, end, signature }] of hooks) {
          copied.push({ start: start.end, end: end.start });
          body +=
            "\n".repeat(start.line - cursor) +
            event +
            ":" +
            signature +
            "=>{" +
            source.slice(start.end, end.start) +
            (event === "activate" ? "}}," : "},");
          cursor = end.line;
        }
        d.props.set("events", body + "}}");
      }
      if (out[end.line - 1])
        copied.push({ start: end.end, end: starts[end.line] - 1 });
    } catch (e) {
      recover(e);
      while (
        i < tokens.length &&
        !(
          tokens[i].line > start.line &&
          (tokens[i].value === "export" || forms.has(peek())) &&
          tokens[i - 1].line < tokens[i].line
        )
      )
        i++;
    }
  }

  function resolve(n: string, line: number, types: string[]) {
    const d = decls.get(n);
    if (imported.has(n)) return n;
    if (!d || !types.includes(d.type))
      report(line, "Expected " + types.join(" or ") + " reference, got " + n);
    return n;
  }
  for (const d of decls.values()) {
    for (const { name, key, line } of d.refs) {
      const types =
        key === "children" || key === "roots" || key === "activate"
          ? entities
          : [key === "map" || key === "environment" ? "texture" : key];
      current = tokens.find((t) => t.line === line && t.value === name);
      resolve(name, line, types);
    }
    current = undefined;
    if (d.type === "shader")
      d.props.set("uniforms", q(Object.fromEntries(d.uniforms)));
    if (d.kind === "shader") {
      const shader = decls.get(d.props.get("shader")!),
        bindings: string[] = [];
      for (const [key, a] of d.bindings) {
        current = a[0];
        try {
          if (!shader) {
            const value =
              a.length > 1
                ? q(a.map(number))
                : id.test(a[0].value)
                  ? resolve(a[0].value, a[0].line, ["texture"])
                  : String(number(a[0]));
            bindings.push(q(key) + ":" + value);
            continue;
          }
          const t = shader.uniforms.get(key),
            l = a[0].line;
          if (!t) fail(l, "Unknown uniform " + key);
          const count = t?.startsWith("vec") ? Number(t.at(-1)) : 1;
          if (a.length !== count) fail(l, key + " expects " + t);
          const value =
            t === "sampler2D"
              ? resolve(a[0].value, l, ["texture"])
              : count === 1
                ? String(number(a[0]))
                : q(a.map(number));
          bindings.push(q(key) + ":" + value);
        } catch (e) {
          recover(e);
        }
      }
      if (shader)
        for (const key of shader.uniforms.keys())
          if (!d.bindings.has(key)) report(d.line, "Missing binding " + key);
      d.props.set(
        "bindings",
        "__tv.bind(" + d.props.get("shader") + ",{" + bindings.join(",") + "})",
      );
    }
  }
  const checked = new Set<string>();
  function visit(d: Decl, path: Set<string>, seen?: Set<string>) {
    if (path.has(d.name)) fail(d.line, "Cycle through " + d.name);
    if (seen?.has(d.name)) fail(d.line, "Multiple parents for " + d.name);
    if (!seen && checked.has(d.name)) return;
    path.add(d.name);
    seen?.add(d.name);
    for (const r of d.refs)
      if (decls.has(r.name) && ["children", "roots"].includes(r.key))
        visit(decls.get(r.name)!, path, seen);
    path.delete(d.name);
    checked.add(d.name);
  }
  let first = true;
  for (const d of decls.values()) {
    edges.set(d.name, {
      line: d.line,
      scene: d.type === "scene",
      children: d.refs
        .filter((r) => r.key === "roots" || r.key === "children")
        .map((r) => r.name),
    });
    current = undefined;
    try {
      visit(d, new Set(), d.type === "scene" ? new Set() : undefined);
    } catch (e) {
      recover(e);
    }
    const annotation =
      d.type === "shader"
        ? "Shader<" + q(Object.fromEntries(d.uniforms)) + ">"
        : d.kind === "shader"
          ? "ShaderMaterialRecipe<typeof " + d.props.get("shader") + ">"
          : "Recipe<" + q(d.type) + (d.kind ? "," + q(d.kind) : "") + ">";
    const props = [...d.props].map(([k, v]) => k + ":" + v).join(",");
    const prefix = first ? 'import * as __tv from "threevibe"; ' : "";
    first = false;
    const code =
      d.leading +
      prefix +
      "export const " +
      d.name +
      ": __tv." +
      annotation +
      " = __tv.define(" +
      q(d.type) +
      "," +
      q(d.name) +
      ",()=>({" +
      props +
      (d.terminated ? "}))" : "}));");
    for (const [offset, text] of code.split("\n").entries()) {
      const line = d.line - 1 + offset;
      out[line] = text + out[line];
    }
  }
  const segments: Segment[] = [];
  for (let j = 0; j < out.length; j++) {
    const text = original[j];
    if (!text) continue;
    const ranges =
      out[j] === text
        ? [{ start: starts[j], end: starts[j] + text.length }]
        : copied;
    let cursor = 0;
    for (const range of ranges) {
      const left = Math.max(starts[j], range.start),
        right = Math.min(starts[j] + text.length, range.end);
      if (left >= right) continue;
      const index = out[j].indexOf(source.slice(left, right), cursor);
      if (index < 0) continue;
      segments.push({
        source: {
          line: j + 1,
          column: left - starts[j] + 1,
          length: right - left,
        },
        lowered: { line: j + 1, column: index + 1, length: right - left },
      });
      cursor = index + right - left;
    }
  }
  return {
    diagnostics,
    segments,
    code: diagnostics.length ? "" : out.join("\n"),
    scenes: [...decls.values()]
      .filter((d) => d.type === "scene")
      .map((d) => d.name),
  };
}
