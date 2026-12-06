import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { Effect } from "effect";
import { AssetError, type Dimension, type Fov, type Unit } from "./domain.vibe";
export * from "./domain.vibe";

type XYZ = [number, number, number];
type Color = string | XYZ;
type Transform = { pos?: XYZ; rot?: XYZ; scale?: XYZ; shadows?: boolean };
type Disposable = { dispose(): void };
type Model = {
  geometry: {
    kind:
      | "box"
      | "sphere"
      | "plane"
      | "torus"
      | "torusKnot"
      | "cylinder"
      | "cone"
      | "icosahedron"
      | "custom";
    radius?: Dimension;
    tube?: Dimension;
    width?: Dimension;
    height?: Dimension;
    depth?: Dimension;
    top?: Dimension;
    segments?: number;
    detail?: number;
    make?: () => T.BufferGeometry;
  };
  shader: {
    vertex: string;
    fragment: string;
    uniforms: Record<string, string>;
  };
  texture: { url: string };
  material: {
    kind: "standard" | "physical" | "toon" | "shader";
    color?: Color;
    roughness?: Unit;
    metalness?: Unit;
    clearcoat?: Unit;
    emissive?: Color;
    map?: Recipe<"texture">;
    shader?: Recipe<"shader">;
    bindings?: Record<string, number | number[] | Recipe<"texture">>;
  };
  camera: {
    kind: "orthographic" | "perspective";
    near?: Dimension;
    far?: Dimension;
    fov?: Fov;
    size?: Dimension;
    pos?: XYZ;
    lookAt?: XYZ;
    orbit?: boolean;
  };
  light: Transform & {
    kind: "ambient" | "directional" | "hemisphere" | "spot" | "point";
    color?: Color;
    ground?: Color;
    intensity?: number;
    target?: XYZ;
    angle?: number;
  };
  mesh: Transform & {
    geometry: Recipe<"geometry">;
    material: Recipe<"material">;
  };
  instanced: Model["mesh"] & {
    count: number;
    layout: (index: number, object: T.Object3D) => void;
  };
  group: Transform & { children: Entity[] };
  scene: {
    camera: Recipe<"camera">;
    roots: Entity[];
    background?: Color;
    fog?: [Color, number, number];
    environment?: "studio" | Recipe<"texture">;
    frame?: (ctx: Context) => (dt: number, t: number) => void;
  };
};
export type Recipe<K extends keyof Model> = {
  name: string;
  type: K;
  read: () => Model[K];
};
type Instances = {
  mesh: T.Mesh;
  group: T.Group;
  instanced: T.InstancedMesh;
  light: T.Light;
  camera: T.PerspectiveCamera | T.OrthographicCamera;
  geometry: T.BufferGeometry;
  material: T.Material;
  texture: T.Texture;
};
type Entity =
  Recipe<"mesh"> | Recipe<"group"> | Recipe<"instanced"> | Recipe<"light">;
export interface Context {
  get<K extends keyof Instances>(recipe: Recipe<K>): Instances[K];
  own<A extends Disposable>(item: A): A;
}
export function define<K extends keyof Model>(
  type: K,
  name: string,
  read: () => Model[K],
): Recipe<K> {
  return { type, name, read };
}
const color = (c: Color = "#ffffff") =>
  typeof c === "string"
    ? new T.Color(c)
    : new T.Color().setRGB(...c, T.SRGBColorSpace);

function shape(g: Model["geometry"]) {
  const { radius: r = 1, width: w = 1, height: h = 1, segments: s = 64 } = g;
  switch (g.kind) {
    case "custom":
      return g.make!();
    case "box":
      return new T.BoxGeometry(w, h, g.depth ?? 1);
    case "plane":
      return new T.PlaneGeometry(w, h, s, s);
    case "sphere":
      return new T.SphereGeometry(r, s, Math.ceil(s / 2));
    case "torus":
      return new T.TorusGeometry(r, g.tube ?? 0.2, 32, s);
    case "torusKnot":
      return new T.TorusKnotGeometry(r, g.tube ?? 0.28, s * 3, 32);
    case "cylinder":
      return new T.CylinderGeometry(g.top ?? r, r, h, s);
    case "cone":
      return new T.ConeGeometry(r, h, s);
    case "icosahedron":
      return new T.IcosahedronGeometry(r, g.detail ?? 0);
  }
}
function lamp(l: Model["light"]) {
  const c = color(l.color),
    i = l.intensity ?? 1;
  switch (l.kind) {
    case "directional":
      return new T.DirectionalLight(c, i);
    case "ambient":
      return new T.AmbientLight(c, i);
    case "point":
      return new T.PointLight(c, i);
    case "spot":
      return new T.SpotLight(c, i, 0, l.angle ?? Math.PI / 3, 0.4);
    case "hemisphere":
      return new T.HemisphereLight(c, color(l.ground), i);
  }
}
export function loadTexture(
  url: string,
  load: (url: string) => Promise<T.Texture> = (s: string) =>
    new T.TextureLoader().loadAsync(s),
) {
  return Effect.tryPromise({
    try: () => load(url),
    catch: (e) => new AssetError({ url, reason: String(e) }),
  });
}
export interface Options {
  renderer?: () => T.WebGLRenderer;
  load?: (url: string) => Promise<T.Texture>;
}
// Register the owner before the first allocation, including partial mounts.
export function mount(spec: Recipe<"scene">, options: Options = {}) {
  return Effect.gen(function* () {
    const resources = yield* Effect.acquireRelease(
      Effect.sync(() => new Set<Disposable>()),
      (items) =>
        Effect.sync(() => {
          const errors: unknown[] = [];
          for (const item of [...items].reverse())
            try {
              item.dispose();
            } catch (e) {
              errors.push(e);
            }
          items.clear();
          if (errors.length)
            throw new AggregateError(errors, "ThreeVibe cleanup failed");
        }),
    );
    function own<A extends Disposable>(a: A) {
      resources.add(a);
      return a;
    }
    const renderer = own(
      options.renderer?.() ??
        new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }),
    );
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    const world = new T.Scene(),
      config = spec.read(),
      cache = new Map<object, unknown>();
    function get<K extends keyof Instances>(r: Recipe<K>): Instances[K] {
      if (!cache.has(r)) throw new Error(r.name + " is outside this scene");
      return cache.get(r) as Instances[K];
    }
    const cam = config.camera.read(),
      near = cam.near ?? 0.1,
      far = cam.far ?? 1000;
    const camera =
      cam.kind === "perspective"
        ? new T.PerspectiveCamera(cam.fov ?? 45, 1, near, far)
        : new T.OrthographicCamera(-1, 1, 1, -1, near, far);
    cache.set(config.camera, camera);
    camera.position.set(...(cam.pos ?? ([0, 0, 6] as XYZ)));
    const target = new T.Vector3(...(cam.lookAt ?? ([0, 0, 0] as XYZ)));
    camera.lookAt(target);
    const controls = cam.orbit
      ? own(new OrbitControls(camera, renderer.domElement))
      : undefined;
    controls?.target.copy(target);
    world.background = color(config.background ?? "#111827");
    if (config.fog)
      world.fog = new T.Fog(color(config.fog[0]), config.fog[1], config.fog[2]);
    function* texture(r: Recipe<"texture">) {
      if (!cache.has(r)) {
        const t = yield* Effect.uninterruptible(
          Effect.map(loadTexture(r.read().url, options.load), own),
        );
        t.colorSpace = T.SRGBColorSpace;
        cache.set(r, t);
      }
      return get(r);
    }
    if (config.environment === "studio") {
      const room = own(new RoomEnvironment()),
        pmrem = own(new T.PMREMGenerator(renderer));
      world.environment = own(pmrem.fromScene(room, 0.04)).texture;
    } else if (config.environment) {
      const env = yield* texture(config.environment);
      env.mapping = T.EquirectangularReflectionMapping;
      world.environment = env;
    }
    function* surface(r: Recipe<"material">) {
      if (cache.has(r)) return get(r);
      const m = r.read();
      let mat: T.Material;
      if (m.kind === "shader") {
        const sh = m.shader!.read(),
          uniforms: Record<string, T.IUniform> = {};
        for (const [k, v] of Object.entries(m.bindings!)) {
          uniforms[k] = {
            value:
              typeof v === "number" || Array.isArray(v) ? v : yield* texture(v),
          };
        }
        const header =
          Object.entries(sh.uniforms)
            .map(([k, v]) => "uniform " + v + " " + k + ";")
            .join("\n") + "\n";
        mat = own(
          new T.ShaderMaterial({
            vertexShader: header + sh.vertex,
            fragmentShader: header + sh.fragment,
            uniforms,
          }),
        );
      } else {
        const base = {
          color: color(m.color),
          emissive: color(m.emissive ?? "#000000"),
          map: m.map ? yield* texture(m.map) : null,
        };
        const pbr = {
          ...base,
          roughness: m.roughness ?? 0.5,
          metalness: m.metalness ?? 0,
        };
        mat = own(
          m.kind === "toon"
            ? new T.MeshToonMaterial(base)
            : m.kind === "physical"
              ? new T.MeshPhysicalMaterial({
                  ...pbr,
                  clearcoat: m.clearcoat ?? 0,
                })
              : new T.MeshStandardMaterial(pbr),
        );
      }
      cache.set(r, mat);
      return mat;
    }
    const pending = config.roots.map((r) => ({
      r,
      parent: world as T.Object3D,
    }));
    for (const { r, parent } of pending) {
      if (cache.has(r)) throw new Error("Multiple parents for " + r.name);
      let obj: T.Object3D;
      if (r.type === "group") {
        obj = new T.Group();
        for (const child of r.read().children)
          pending.push({ r: child, parent: obj });
      } else if (r.type === "light") {
        const l = r.read(),
          light = lamp(l);
        own(light);
        if ("target" in light) {
          light.target.position.set(...(l.target ?? ([0, 0, 0] as XYZ)));
          parent.add(light.target);
        }
        obj = light;
      } else {
        const m = r.read();
        if (!cache.has(m.geometry))
          cache.set(m.geometry, own(shape(m.geometry.read())));
        const geo = get(m.geometry),
          mat = yield* surface(m.material);
        if (r.type === "instanced") {
          const m = r.read();
          const batch = own(new T.InstancedMesh(geo, mat, m.count)),
            scratch = new T.Object3D();
          for (let i = 0; i < m.count; i++) {
            scratch.position.setScalar(0);
            scratch.rotation.set(0, 0, 0);
            scratch.scale.setScalar(1);
            m.layout(i, scratch);
            scratch.updateMatrix();
            batch.setMatrixAt(i, scratch.matrix);
          }
          batch.instanceMatrix.needsUpdate = true;
          obj = batch;
        } else obj = new T.Mesh(geo, mat);
      }
      const a = r.read();
      obj.name = r.name;
      if (a.pos) obj.position.set(...a.pos);
      if (a.rot) obj.rotation.set(...a.rot);
      if (a.scale) obj.scale.set(...a.scale);
      if (a.shadows) obj.castShadow = obj.receiveShadow = true;
      parent.add(obj);
      cache.set(r, obj);
    }
    const ctx = { get, own },
      frame = config.frame?.(ctx);
    function resize(width: number, height: number) {
      const aspect = width / height;
      renderer.setSize(width, height, false);
      if (camera instanceof T.PerspectiveCamera) camera.aspect = aspect;
      else {
        const h = (cam.size ?? 6) / 2;
        camera.left = -h * aspect;
        camera.right = h * aspect;
        camera.top = h;
        camera.bottom = -h;
      }
      camera.updateProjectionMatrix();
    }
    function draw(dt: number, t: number) {
      frame?.(dt, t);
      controls?.update();
      renderer.render(world, camera);
    }
    return { world, camera, renderer, resize, draw, ...ctx };
  });
}
