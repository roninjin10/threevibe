import { Effect } from "effect";
import { mount } from "threevibe";

export function preview(scene) {
  const fixed = new URLSearchParams(location.search).has("capture");
  const run = Effect.scoped(
    Effect.gen(function* () {
      const view = yield* mount(scene);
      const canvas = view.renderer.domElement;
      document.body.append(canvas);
      const resize = () => view.resize(innerWidth, innerHeight);
      resize();
      let raf,
        previous = 0;
      const start = performance.now();
      yield* Effect.callback((resume) => {
        function loop(now) {
          try {
            const time = (now - start) / 1000;
            view.draw(Math.min(0.1, time - previous), time);
            previous = time;
            if (!fixed) raf = requestAnimationFrame(loop);
            window.ready = true;
          } catch (e) {
            resume(Effect.die(e));
          }
        }
        const close = () => resume(Effect.void);
        addEventListener("pagehide", close);
        addEventListener("resize", resize);
        if (fixed) {
          try {
            view.draw(0, 0);
            view.draw(1 / 60, 1.25);
            window.ready = true;
          } catch (e) {
            resume(Effect.die(e));
          }
        } else loop(start);
        return Effect.sync(() => {
          cancelAnimationFrame(raf);
          removeEventListener("resize", resize);
          removeEventListener("pagehide", close);
          canvas.remove();
        });
      });
    }),
  );
  Effect.runPromise(run).catch((e) => {
    console.error(e);
    document.body.textContent = String(e);
    window.failed = String(e);
  });
}
