import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { Effect } from "effect";
import {
  AssetError,
  type Dimension,
  type Fov,
  type Ior,
  type Unit,
} from "./domain.vibe";
export * from "./domain.vibe";

type XYZ = [number, number, number];
type Color = string | XYZ;
type Transform = { pos?: XYZ; rot?: XYZ; scale?: XYZ; shadows?: boolean };
type Disposable = { dispose(): void };
const modes = {
  none: T.NoToneMapping,
  linear: T.LinearToneMapping,
  reinhard: T.ReinhardToneMapping,
  cineon: T.CineonToneMapping,
  aces: T.ACESFilmicToneMapping,
  agx: T.AgXToneMapping,
};
export interface Hit {
  target: Entity;
  name: string;
  object: T.Object3D;
  point: T.Vector3;
  distance: number;
  uv: T.Vector2 | undefined;
}
interface Events {
  frame?: (dt: number, t: number) => void;
  click?: (hit: Hit) => void;
  hover?: (hit: Hit) => void;
  leave?: () => void;
  activate?: { target: Entity; label: string; run: () => void };
}
type Model = {
  postprocess: {
    bloom?: XYZ;
    toneMapping?: keyof typeof modes;
    exposure?: number;
  };
  model: Transform & { url: string };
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
    transmission?: Unit;
    ior?: Ior;
    thickness?: number;
    opacity?: Unit;
    transparent?: boolean;
    wireframe?: boolean;
    envMapIntensity?: number;
    emissiveIntensity?: number;
    side?: "front" | "back" | "double";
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
    postprocess?: Recipe<"postprocess">;
    events?: (ctx: Context) => Events;
    frame?: (ctx: Context) => (dt: number, t: number) => void;
  };
};
type Variant<K extends keyof Model> = Model[K] extends { kind: infer V }
  ? V
  : never;
export type Recipe<K extends keyof Model, V extends Variant<K> = Variant<K>> = {
  name: string;
  type: K;
  read: () => Model[K] & ([V] extends [never] ? unknown : { kind: V });
};
type UniformTypes = {
  float: number;
  vec2: [number, number];
  vec3: XYZ;
  vec4: [number, number, number, number];
  sampler2D: T.Texture;
};
type UniformMap = Record<string, keyof UniformTypes>;
export type Shader<U extends UniformMap = UniformMap> = {
  type: "shader";
  name: string;
  read: () => { vertex: string; fragment: string; uniforms: U };
};
type Values<S extends Shader> = {
  [P in keyof ReturnType<S["read"]>["uniforms"]]: UniformTypes[ReturnType<
    S["read"]
  >["uniforms"][P]];
};
type Bindings<S extends Shader> = {
  [P in keyof Values<S>]: Values<S>[P] extends T.Texture
    ? Recipe<"texture">
    : Values<S>[P];
};
export function bind<S extends Shader>(_: S, values: Bindings<NoInfer<S>>) {
  return values;
}
export type ShaderMaterialRecipe<S extends Shader> = Recipe<
  "material",
  "shader"
> & { readonly uniformTypes?: Values<S> };
type Variants = {
  perspective: T.PerspectiveCamera;
  orthographic: T.OrthographicCamera;
  ambient: T.AmbientLight;
  directional: T.DirectionalLight;
  point: T.PointLight;
  spot: T.SpotLight;
  hemisphere: T.HemisphereLight;
  standard: T.MeshStandardMaterial;
  physical: T.MeshPhysicalMaterial;
  toon: T.MeshToonMaterial;
  shader: T.ShaderMaterial;
  box: T.BoxGeometry;
  plane: T.PlaneGeometry;
  torus: T.TorusGeometry;
  torusKnot: T.TorusKnotGeometry;
  sphere: T.SphereGeometry;
  cone: T.ConeGeometry;
  cylinder: T.CylinderGeometry;
  icosahedron: T.IcosahedronGeometry;
  custom: T.BufferGeometry;
};
type Instances = {
  model: T.Group;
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
  | Recipe<"model">
  | Recipe<"mesh">
  | Recipe<"group">
  | Recipe<"instanced">
  | Recipe<"light">;
export interface Context {
  get<K extends keyof Instances, V extends Variant<K>>(
    recipe: Recipe<K, V>,
  ): [V] extends [never] ? Instances[K] : Variants[V & keyof Variants];
  uniform<U, P extends keyof U & string>(
    recipe: Recipe<"material", "shader"> & { readonly uniformTypes?: U },
    name: P,
    value: NoInfer<U[P]>,
  ): void;
  own<A extends Disposable>(item: A): A;
}
export function define<
  K extends keyof Model,
  const R extends Model[K] = Model[K],
>(
  type: K,
  name: string,
  read: () => R,
): { type: K; name: string; read: () => R } {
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
export function loadModel(
  url: string,
  load: (url: string) => Promise<T.Group> = async (url) =>
    (await new GLTFLoader().loadAsync(url)).scene,
) {
  return Effect.tryPromise({
    try: () => load(url),
    catch: (e) => new AssetError({ url, reason: String(e) }),
  });
}

function hasMaterial(
  node: T.Object3D,
): node is T.Mesh | T.Line | T.Points | T.Sprite {
  return (
    node instanceof T.Mesh ||
    node instanceof T.Line ||
    node instanceof T.Points ||
    node instanceof T.Sprite
  );
}

function visibleMaterial({ object, face }: T.Intersection) {
  if (!hasMaterial(object)) return true;
  const { material } = object;
  const active = Array.isArray(material)
    ? material[face?.materialIndex ?? 0]
    : material;
  return active?.visible === true;
}

function ownModel(
  root: T.Group,
  own: (item: Disposable) => Disposable,
  shadows = false,
) {
  const seen = new Set<object>();
  function ownUniform(value: unknown) {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (value instanceof T.Texture) {
      own(value);
      return;
    }
    // Follow arrays and GLSL structs without traversing arbitrary Three objects.
    const proto = Object.getPrototypeOf(value);
    if (Array.isArray(value) || proto === Object.prototype || proto === null)
      for (const child of Object.values(value)) ownUniform(child);
  }
  function ownMaterial(material: T.Material) {
    own(material);
    for (const value of Object.values(material))
      if (value instanceof T.Texture) own(value);
    if (material instanceof T.ShaderMaterial)
      for (const uniform of Object.values(material.uniforms))
        ownUniform(uniform.value);
  }
  root.traverse((node) => {
    if (node instanceof T.Light) own(node);
    if (node instanceof T.InstancedMesh) own(node);
    if (node instanceof T.SkinnedMesh && node.skeleton) own(node.skeleton);
    if (!hasMaterial(node)) return;
    if (shadows) node.castShadow = node.receiveShadow = true;
    // Three shares one geometry across all sprites, including other mounts.
    if (!(node instanceof T.Sprite)) own(node.geometry);
    if (Array.isArray(node.material)) node.material.forEach(ownMaterial);
    else ownMaterial(node.material);
  });
}
export interface Options {
  loadModel?: (url: string) => Promise<T.Group>;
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
    const cam = config.camera.read();
    const { near = 0.1, far = 1000 } = cam;
    if (
      !Number.isFinite(near) ||
      !Number.isFinite(far) ||
      near <= 0 ||
      near >= far
    )
      throw new RangeError("Camera requires finite planes with 0 < near < far");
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
                  transmission: m.transmission ?? 0,
                  ior: m.ior ?? 1.5,
                  thickness: m.thickness ?? 0,
                  opacity: m.opacity ?? 1,
                  transparent: m.transparent ?? false,
                  wireframe: m.wireframe ?? false,
                  envMapIntensity: m.envMapIntensity ?? 1,
                  emissiveIntensity: m.emissiveIntensity ?? 1,
                  side: {
                    front: T.FrontSide,
                    back: T.BackSide,
                    double: T.DoubleSide,
                  }[m.side ?? "front"],
                })
              : new T.MeshStandardMaterial(pbr),
        );
      }
      cache.set(r, mat);
      return mat;
    }
    const targets = new Map<T.Object3D, Entity>();
    const pending = config.roots.map((r) => ({
      r,
      parent: world as T.Object3D,
    }));
    for (const { r, parent } of pending) {
      if (cache.has(r)) throw new Error("Multiple parents for " + r.name);
      let obj: T.Object3D;
      if (r.type === "model") {
        const m = r.read();
        obj = yield* Effect.uninterruptible(
          Effect.map(loadModel(m.url, options.loadModel), (root) => {
            ownModel(root, own, m.shadows);
            return root;
          }),
        );
      } else if (r.type === "group") {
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
            scratch = new T.Object3D(),
            order = scratch.rotation.order;
          for (let i = 0; i < m.count; i++) {
            scratch.position.setScalar(0);
            scratch.rotation.set(0, 0, 0, order);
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
      targets.set(obj, r);
      cache.set(r, obj);
    }
    const ctx: Context = {
      get: get as Context["get"],
      own,
      uniform(recipe, name, value) {
        const material = ctx.get(recipe);
        material.uniforms[name].value = value;
      },
    };
    const events = config.events?.(ctx);
    const frame = events?.frame ?? config.frame?.(ctx);
    const canvas = renderer.domElement;
    const action = events?.activate;
    const clickable = events?.click || action;
    let dragged = false;
    function listen(
      type: "click" | "pointermove",
      handler: (hit: Hit) => void,
    ) {
      const ray = new T.Raycaster();
      let hovering = false;
      function leave() {
        if (!hovering) return;
        hovering = false;
        events?.leave?.();
      }
      function pick(e: MouseEvent) {
        if (type === "click" && dragged) {
          dragged = false;
          return;
        }
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return leave();
        world.updateMatrixWorld();
        camera.updateMatrixWorld();
        ray.setFromCamera(
          new T.Vector2(
            (2 * (e.clientX - rect.left)) / rect.width - 1,
            1 - (2 * (e.clientY - rect.top)) / rect.height,
          ),
          camera,
        );
        for (const hit of ray.intersectObjects(world.children, true)) {
          if (!visibleMaterial(hit)) continue;
          const { object, point, distance, uv } = hit;
          let node: T.Object3D | null = object,
            target: Entity | undefined,
            visible = true;
          while (node) {
            if (!node.visible) visible = false;
            target ??= targets.get(node);
            node = node.parent;
          }
          if (target && visible) {
            hovering = type === "pointermove";
            handler({ target, name: target.name, object, point, distance, uv });
            return;
          }
        }
        leave();
      }
      canvas.addEventListener(type, pick);
      if (type === "pointermove") canvas.addEventListener("pointerleave", leave);
      own({
        dispose() {
          canvas.removeEventListener(type, pick);
          if (type === "pointermove")
            canvas.removeEventListener("pointerleave", leave);
        },
      });
    }
    if (clickable && controls) {
      // Browsers also send click after a drag that ends on the same canvas.
      let x = 0,
        y = 0;
      const press = (e: PointerEvent) => {
        x = e.clientX;
        y = e.clientY;
        dragged = false;
      };
      const move = (e: PointerEvent) => {
        if (e.buttons && Math.hypot(e.clientX - x, e.clientY - y) > 4)
          dragged = true;
      };
      canvas.addEventListener("pointerdown", press);
      canvas.addEventListener("pointermove", move);
      own({
        dispose() {
          canvas.removeEventListener("pointerdown", press);
          canvas.removeEventListener("pointermove", move);
        },
      });
    }
    if (clickable)
      listen("click", (hit) => {
        if (action && hit.target === action.target) action.run();
        events?.click?.(hit);
      });
    if (events?.hover) listen("pointermove", events.hover);
    let composer: EffectComposer | undefined;
    if (config.postprocess) {
      const fx = config.postprocess.read();
      renderer.toneMapping = modes[fx.toneMapping ?? "aces"];
      renderer.toneMappingExposure = fx.exposure ?? 1;
      composer = own(new EffectComposer(renderer));
      composer.addPass(own(new RenderPass(world, camera)));
      if (fx.bloom)
        composer.addPass(
          own(
            new UnrealBloomPass(
              renderer.getDrawingBufferSize(new T.Vector2()),
              ...fx.bloom,
            ),
          ),
        );
      composer.addPass(own(new OutputPass()));
    }
    function resize(width: number, height: number) {
      composer?.setSize(width, height);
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
      if (composer) composer.render(dt);
      else renderer.render(world, camera);
    }
    return { world, camera, renderer, composer, action, resize, draw, ...ctx };
  });
}
