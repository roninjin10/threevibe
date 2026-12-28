import { Effect } from "effect";
import { mount } from "threevibe";

export function preview(scene) {
  const fixed = new URLSearchParams(location.search).has("capture");
  const run = Effect.scoped(
    Effect.gen(function* () {
      const view = yield* mount(scene);
      const canvas = view.renderer.domElement;
      yield* Effect.callback((resume) => {
        let raf,
          previous = 0;
        const start = performance.now();
        const close = () => resume(Effect.void);
        function resize() {
          try {
            view.resize(innerWidth, innerHeight);
          } catch (e) {
            resume(Effect.die(e));
          }
        }
        // A callback cancellation handler alone would miss normal pagehide
        // completion. Attach DOM cleanup to the same scope as the renderer.
        view.own({
          dispose() {
            cancelAnimationFrame(raf);
            removeEventListener("resize", resize);
            removeEventListener("pagehide", close);
            canvas.remove();
          },
        });
        function loop(now) {
          try {
            const time = Math.max(previous, (now - start) / 1000);
            view.draw(Math.min(0.1, time - previous), time);
            previous = time;
            raf = requestAnimationFrame(loop);
            window.ready = true;
          } catch (e) {
            resume(Effect.die(e));
          }
        }
        canvas.setAttribute("aria-label", document.title);
        document.body.append(canvas);
        if (view.action && !fixed) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = view.action.label;
          button.style.cssText =
            "position:fixed;bottom:16px;left:16px;padding:12px 16px;border:1px solid #a4cbff;" +
            "border-radius:8px;background:#11152b;color:white;font:600 14px system-ui;" +
            "cursor:pointer;outline-offset:4px";
          button.onclick = view.action.run;
          document.body.append(button);
          view.own({ dispose: () => button.remove() });
        }
        addEventListener("pagehide", close);
        addEventListener("resize", resize);
        try {
          view.resize(innerWidth, innerHeight);
          if (fixed) {
            view.draw(0, 0);
            view.draw(1 / 60, 1.25);
            window.ready = true;
          } else loop(start);
        } catch (e) {
          resume(Effect.die(e));
        }
      });
    }),
  );
  Effect.runPromise(run).catch((e) => {
    console.error(e);
    document.body.textContent = String(e);
    window.failed = String(e);
  });
}
