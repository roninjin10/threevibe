import { Effect } from "effect";
import { mount, define } from "threevibe";

const camera = define("camera", "Eye", () => ({
  kind: "perspective",
  orbit: true,
}));
const geometry = define("geometry", "Ball", () => ({
  kind: "sphere",
  radius: 2,
}));
const material = define("material", "Paint", () => ({ kind: "standard" }));
const subject = define("mesh", "Subject", () => ({ geometry, material }));
window.clicks = 0;
const scene = define("scene", "Click", () => ({
  camera,
  roots: [subject],
  events: () => ({
    click() {
      window.clicks++;
    },
  }),
}));
window.finished = Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const view = yield* mount(scene);
      document.body.style.margin = "0";
      document.body.append(view.renderer.domElement);
      view.resize(400, 250);
      view.draw(0, 0);
      yield* Effect.callback((resume) => {
        window.finish = () => resume(Effect.void);
        window.ready = true;
      });
    }),
  ),
);
