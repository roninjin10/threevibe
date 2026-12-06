import * as T from "three";
import { Effect } from "effect";
import { mount, define } from "threevibe";
import {
  Foundry,
  Knot,
  Copper,
  Loop,
  Key,
} from "../.threevibe/js/examples/studio.three.js";

const counts = {
  renderer: 0,
  geometry: 0,
  material: 0,
  target: 0,
  shadow: 0,
  texture: 0,
};
function watch(item, key) {
  item.addEventListener("dispose", () => counts[key]++);
}
const canvas = document.createElement("canvas");
canvas.width = canvas.height = 4;
const paint = canvas.getContext("2d");
paint.fillStyle = "white";
paint.fillRect(0, 0, 4, 4);
const map = define("texture", "White", () => ({ url: canvas.toDataURL() }));
const enamel = define("material", "Enamel", () => ({ ...Copper.read(), map }));
const subject = define("mesh", "Subject", () => ({
  ...Knot.read(),
  material: enamel,
  pos: [2, 0, 0],
}));
const scene = define("scene", "Test", () => ({
  ...Foundry.read(),
  roots: [...Foundry.read().roots, subject],
}));
window.result = Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const view = yield* mount(scene);
      const renderer = view.renderer;
      const release = renderer.dispose.bind(renderer);
      renderer.dispose = () => {
        counts.renderer++;
        release();
      };
      view.resize(320, 200);
      view.draw(0, 0);
      const before = renderer.domElement.toDataURL();
      view.draw(1, 1);
      if (before === renderer.domElement.toDataURL())
        throw Error("Animated frames are identical");
      watch(view.get(Loop), "geometry");
      watch(view.get(Copper), "material");
      watch(view.get(map), "texture");
      watch(view.get(Key).shadow.map, "shadow");
      const target = view.own(new T.WebGLRenderTarget(32, 32));
      renderer.setRenderTarget(target);
      renderer.render(view.world, view.camera);
      renderer.setRenderTarget(null);
      watch(target, "target");
    }),
  ),
).then(() => counts);
