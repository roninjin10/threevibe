import { Effect } from "effect";
import { mount, define } from "threevibe";
import {
  Atelier,
  Sun,
  Prism,
  Ember,
} from "../.threevibe/js/examples/atelier/scene.three.js";
const counts = {};
function spy(item, key) {
  const release = item.dispose.bind(item);
  item.dispose = () => {
    counts[key] = (counts[key] ?? 0) + 1;
    release();
  };
}
const original = Atelier.read();
let hit,
  clicks = 0;
const scene = define("scene", "Test", () => ({
  ...original,
  events(ctx) {
    const events = original.events(ctx);
    return {
      ...events,
      click(h) {
        clicks++;
        hit = h;
        events.click?.(h);
      },
    };
  },
}));
window.finished = Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const view = yield* mount(scene);
      const { composer, renderer, camera } = view;
      const canvas = renderer.domElement;
      document.body.style.margin = "0";
      document.body.append(canvas);
      view.resize(256, 160);
      view.resize(400, 250);
      if (composer.renderTarget1.width !== 400)
        throw Error("Wrong composer size");
      const model = view.get(Prism),
        mesh = model.children[0];
      function draw() {
        view.draw(0, 1);
        return canvas.toDataURL();
      }
      model.visible = false;
      const without = draw();
      model.visible = true;
      const withModel = draw();
      const bloomPass = composer.passes[1];
      bloomPass.enabled = false;
      const unlit = draw();
      bloomPass.enabled = true;
      const before = draw();
      if (before === unlit) throw Error("Bloom did not affect pixels");
      if (withModel === without) throw Error("GLTF did not affect frame");
      spy(composer, "composer");
      for (const pass of composer.passes) spy(pass, "passes");
      const bloom = composer.passes[1];
      for (const target of [
        composer.renderTarget1,
        composer.renderTarget2,
        bloom.renderTargetBright,
        ...bloom.renderTargetsHorizontal,
        ...bloom.renderTargetsVertical,
      ])
        spy(target, "targets");
      for (const item of [mesh.geometry, mesh.material]) spy(item, "model");
      yield* Effect.callback((resume) => {
        window.emberScale = () => view.get(Ember).scale.x;
        window.checkHit = () => {
          const p = hit.point.clone().project(camera);
          if (
            hit.target !== Sun ||
            hit.object !== view.get(Sun) ||
            hit.name !== "Sun" ||
            !hit.uv ||
            Math.abs(hit.distance - hit.point.distanceTo(camera.position)) >
              1e-5 ||
            Math.hypot(p.x, p.y) > 1e-5 ||
            Math.abs(hit.point.length() - 1.06) > 0.005
          )
            throw Error("Incorrect intersection");
          if (view.get(Ember).scale.x <= 1) throw Error("Missing hover");
          if (before === draw()) throw Error("Click did not change pixels");
          resume(Effect.void);
        };
      });
    }),
  ),
).then(() => {
  document
    .querySelector("canvas")
    .dispatchEvent(new MouseEvent("click", { clientX: 200, clientY: 125 }));
  document.querySelector("canvas").dispatchEvent(new PointerEvent("pointerleave"));
  if (window.emberScale() !== 1.32) throw Error("Leaked pointerleave listener");
  return { ...counts, clicks };
});
