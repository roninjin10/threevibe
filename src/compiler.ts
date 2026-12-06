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
export function lex(source: string) {
  const tokens: Token[] = [];
  const re =
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|\s+|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60|[A-Za-z_$][\w$]*|#[\da-zA-Z]+|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|./giy;
  let line = 1,
    m;
  while ((m = re.exec(source))) {
    const value = m[0],
      start = m.index;
    if (!/^(?:\s|\/\/|\/\*)/.test(value)) {
      // Skip regex literals in expression position. Braces in a brand's
      // regular expression must not change the enclosing declaration depth.
      if (
        value === "/" &&
        /^(?:=|>|return|\(|,|:|!|\[)$/.test(tokens.at(-1)?.value ?? "=")
      ) {
        const literal = source
          .slice(start)
          .match(/^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/[a-z]*/i);
        if (literal) {
          re.lastIndex = start + literal[0].length;
          tokens.push({ value: literal[0], line, start, end: re.lastIndex });
          continue;
        }
      }
      tokens.push({ value, line, start, end: re.lastIndex });
    }
    line += value.split("\n").length - 1;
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
    physical: "color emissive map roughness metalness clearcoat",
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
  scene: "camera roots background environment fog state on",
};
const id = /^[a-zA-Z_$][\w$]*$/;
const q = (s: unknown) => JSON.stringify(s);
type Decl = {
  name: string;
  type: string;
  kind: string;
  line: number;
  props: Map<string, string>;
  refs: { key: string; name: string; line: number }[];
  uniforms: Map<string, string>;
  bindings: Map<string, Token[]>;
};
const entities = ["mesh", "instanced", "group", "light"];
export function lower({
  source,
  fileName = "input.three",
}: {
  source: string;
  fileName?: string;
}) {
  const tokens = lex(source),
    out = source.split("\n"),
    decls = new Map<string, Decl>();
  let i = 0,
    depth = 0;
  const fail = (line: number, msg: string): never => {
    throw new Diagnostic(fileName, line, msg);
  };
  const peek = () => tokens[i]?.value;
  function take() {
    return tokens[i++] ?? fail(out.length, "Unexpected end of input");
  }
  function expect(s: string) {
    const t = take();
    if (t.value !== s) fail(t.line, "Expected " + s + ", got " + t.value);
  }
  function name() {
    const t = take();
    if (!id.test(t.value)) fail(t.line, "Expected identifier");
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
      type = tokens[i + offset]?.value;
    if (
      depth ||
      !Object.hasOwn({ ...fields, ...variants }, type) ||
      !id.test(tokens[i + offset + 1]?.value ?? "") ||
      tokens[i + offset + 1].line !== start.line ||
      tokens[i - 1]?.line === start.line
    ) {
      const t = take();
      if (["{", "(", "["].includes(t.value)) depth++;
      if (["}", ")", "]"].includes(t.value)) depth = Math.max(0, depth - 1);
      continue;
    }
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
      props: new Map(),
      refs: [],
      uniforms: new Map(),
      bindings: new Map(),
    };
    decls.set(n, d);
    expect("{");
    const state = new Map<string, number>(),
      numeric = new Map<string, number>();
    let frame: { start: Token; end: Token } | undefined;
    while (peek() !== "}") {
      if (peek() === ";") {
        i++;
        continue;
      }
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
        for (const word of ["frame", "(", "dt", ",", "t", ")", "{"])
          expect(word);
        const open = tokens[i - 1];
        let balance = 1;
        while (balance) {
          const v = take().value;
          if (v === "{") balance++;
          if (v === "}") balance--;
        }
        frame = { start: open, end: tokens[i - 1] };
        d.props.set(k, "");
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
        id.test(t.value) ? t.value : fail(L, "Expected identifier for " + k);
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
            !["float", "vec2", "vec3", "vec4", "sampler2D"].includes(a[1].value)
          )
            fail(L, "Unsupported uniform type");
          if (d.uniforms.has(keyName)) fail(L, "Duplicate uniform " + keyName);
          d.uniforms.set(keyName, a[1].value);
        } else if (k === "state") {
          arity(2);
          if (["ctx", "dt", "t"].includes(keyName))
            fail(L, "Reserved frame name " + keyName);
          if (state.has(keyName)) fail(L, "Duplicate state " + keyName);
          state.set(keyName, number(a[1]));
        } else {
          if (d.bindings.has(keyName)) fail(L, "Duplicate binding " + keyName);
          d.bindings.set(keyName, a.slice(1));
        }
        continue;
      } else if (["background", "color", "ground", "emissive"].includes(k))
        code = rgb(a);
      else if (k === "fog") {
        if (a.length !== 3 && a.length !== 5)
          fail(L, "Expected fog color near far");
        const [near, far] = a.slice(-2).map(number);
        if (near < 0 || near >= far) fail(L, "Fog requires 0 <= near < far");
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
        if (k === "environment" && v === "studio") code = q(v);
        else if (
          [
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
        else if (k === "shadows" || k === "orbit") {
          if (!["true", "false"].includes(v)) fail(L, "Expected boolean");
          code = v;
        } else if (k === "url") {
          if (!/^"[^"]+"$/.test(v)) fail(L, "Expected quoted URL");
          code = v;
        } else if (k === "vertex" || k === "fragment") {
          if (!/^\x60[\s\S]*\x60$/.test(v) || !/\bvoid\s+main\s*\(/.test(v))
            fail(L, "Expected backtick GLSL block with void main()");
          if (
            /\buniform\s+/.test(v.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ""))
          )
            fail(L, "Declare uniforms on the shader, outside GLSL");
          code = q(v.slice(1, -1));
        } else {
          const x = number(a[0]);
          numeric.set(k, x);
          code = String(x);
          if (["roughness", "metalness", "clearcoat"].includes(k)) {
            if (x < 0 || x > 1) fail(L, k + " must be in [0, 1]");
            code = "__tv.unit(" + x + ")";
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
              fail(L, k + " must be an integer in [" + min + ", " + max + "]");
          } else if (k === "intensity" || k === "angle") {
            if (x < 0 || (k === "angle" && (x === 0 || x > Math.PI / 2)))
              fail(L, "Invalid " + k);
          } else {
            if (x <= 0) fail(L, k + " must be positive");
            code = "__tv.dimension(" + x + ")";
          }
        }
      }
      d.props.set(k, code);
    }
    const end = take();
    if (peek() === ";") take();
    if (tokens[i]?.line === tokens[i - 1].line)
      fail(end.line, "Place the next declaration on a new line");
    for (let j = line - 1; j < end.line; j++) out[j] = "";
    if (kind) d.props.set("kind", q(kind));
    const required: Record<string, string> = {
      mesh: "geometry material",
      instanced: "geometry material count layout",
      group: "children",
      scene: "camera roots",
      texture: "url",
      shader: "vertex fragment",
    };
    for (const field of (
      required[type] ??
      (kind === "custom" ? "make" : kind === "shader" ? "shader" : "")
    )
      .split(" ")
      .filter(Boolean)) {
      if (!d.props.has(field)) fail(line, n + " needs " + field);
    }
    if (type === "camera") {
      const plane = (k: string, f: number) => numeric.get(k) ?? f;
      if (plane("near", 0.1) >= plane("far", 1000))
        fail(line, "Camera requires near < far");
    }
    if (state.size && !frame) fail(line, "state needs on frame(dt, t)");
    if (frame) {
      const init = [...state]
        .map(([k, v]) => "let " + k + "=" + v + ";")
        .join("");
      d.props.delete("on");
      d.props.set(
        "frame",
        "(ctx)=>{" +
          init +
          "return (dt,t)=>{" +
          "\n".repeat(frame.start.line - line) +
          source.slice(frame.start.end, frame.end.start) +
          "}}",
      );
    }
  }

  function resolve(n: string, line: number, types: string[]) {
    const d = decls.get(n);
    if (!d || !types.includes(d.type))
      return fail(
        line,
        "Expected " + types.join(" or ") + " reference, got " + n,
      );
    return d;
  }
  for (const d of decls.values()) {
    for (const { name, key, line } of d.refs) {
      const types =
        key === "children" || key === "roots"
          ? entities
          : [key === "map" || key === "environment" ? "texture" : key];
      resolve(name, line, types);
    }
    if (d.type === "shader")
      d.props.set("uniforms", q(Object.fromEntries(d.uniforms)));
    if (d.kind === "shader") {
      const shader = decls.get(d.props.get("shader")!)!,
        bindings: string[] = [];
      for (const [key, a] of d.bindings) {
        const t = shader.uniforms.get(key),
          l = a[0].line;
        if (!t) fail(l, "Unknown uniform " + key);
        const count = t?.startsWith("vec") ? Number(t.at(-1)) : 1;
        if (a.length !== count) fail(l, key + " expects " + t);
        const value =
          t === "sampler2D"
            ? resolve(a[0].value, l, ["texture"]).name
            : count === 1
              ? String(number(a[0]))
              : q(a.map(number));
        bindings.push(q(key) + ":" + value);
      }
      for (const key of shader.uniforms.keys())
        if (!d.bindings.has(key)) fail(d.line, "Missing binding " + key);
      d.props.set("bindings", "{" + bindings.join(",") + "}");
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
      if (["children", "roots"].includes(r.key))
        visit(decls.get(r.name)!, path, seen);
    path.delete(d.name);
    checked.add(d.name);
  }
  let first = true;
  for (const d of decls.values()) {
    visit(d, new Set(), d.type === "scene" ? new Set() : undefined);
    const props = [...d.props].map(([k, v]) => k + ":" + v).join(",");
    const prefix = first ? 'import * as __tv from "threevibe"; ' : "";
    first = false;
    const code =
      prefix +
      "export const " +
      d.name +
      ": __tv.Recipe<" +
      q(d.type) +
      "> = __tv.define(" +
      q(d.type) +
      "," +
      q(d.name) +
      ",()=>({" +
      props +
      "}));";
    const lines = code.split("\n");
    out.splice(d.line - 1, lines.length, ...lines);
  }
  return {
    code: out.join("\n"),
    scenes: [...decls.values()]
      .filter((d) => d.type === "scene")
      .map((d) => d.name),
  };
}
