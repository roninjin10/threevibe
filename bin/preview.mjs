import { Effect } from "effect";
import { AssetError, mount } from "threevibe";
import { showDiagnostics } from "./diagnostics.mjs";

function assetFailure(url) {
  // Keep credentials, query strings and embedded data out of diagnostics.
  let label = "a scene asset";
  try {
    const { protocol, pathname } = new URL(url, document.baseURI);
    const name = pathname.split("/").pop();
    if (
      ["http:", "https:", "file:"].includes(protocol) &&
      /^[\w.-]{1,80}\.[a-z0-9]{1,8}$/i.test(name)
    )
      label = name;
  } catch {
    // A malformed URL still needs a useful recovery hint.
  }
  return (
    "Could not load " + label + ". Check the file path and cross-origin access."
  );
}

function shaderFailure(gl, program, vertex, fragment) {
  let stage = "Shader link";
  let log = gl.getProgramInfoLog(program);
  for (const [name, shader] of [
    ["Vertex", vertex],
    ["Fragment", fragment],
  ]) {
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      stage = name + " shader compilation";
      log = gl.getShaderInfoLog(shader);
      break;
    }
  }
  const detail = log?.trim().split(/\r?\n/, 1)[0] || "Check the GLSL source.";
  return stage + " failed. " + detail.slice(0, 240);
}

export function preview(scene) {
  const container = document.createElement("main");
  document.body.append(container);
  let shaderError;
  const fixed = new URLSearchParams(location.search).has("capture");
  const run = Effect.scoped(
    Effect.gen(function* () {
      const view = yield* mount(scene);
      const canvas = view.renderer.domElement;
      view.renderer.debug.onShaderError = (...args) => {
        shaderError ??= shaderFailure(...args);
      };
      // Let Three finish the render pass before closing the Effect scope.
      function draw(dt, time) {
        view.draw(dt, time);
        if (shaderError) throw new Error(shaderError);
      }
      yield* Effect.callback((resume) => {
        let raf,
          previous = 0;
        const reduced = matchMedia("(prefers-reduced-motion: reduce)");
        let start = performance.now();
        const close = () => resume(Effect.void);
        function resize() {
          try {
            view.resize(innerWidth, innerHeight);
            if (fixed) {
              // Repaint the captured pose without running stateful frame hooks again.
              if (view.composer) view.composer.render(0);
              else view.renderer.render(view.world, view.camera);
              if (shaderError) throw new Error(shaderError);
            }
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
            // Keep drawing input changes. Rebase the clock on the first frame
            // after a pause so elapsed time never includes the paused interval.
            let time = previous;
            if (reduced.matches) start = undefined;
            else if (start === undefined) start = now - previous * 1000;
            else time = Math.max(previous, (now - start) / 1000);
            draw(Math.min(0.1, time - previous), time);
            previous = time;
            raf = requestAnimationFrame(loop);
            window.ready = true;
          } catch (e) {
            resume(Effect.die(e));
          }
        }
        canvas.setAttribute("aria-label", document.title);
        container.append(canvas);
        if (view.action && !fixed) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = view.action.label;
          button.style.cssText =
            "position:fixed;bottom:16px;left:16px;padding:12px 16px;border:1px solid #a4cbff;" +
            "border-radius:8px;background:#11152b;color:white;font:600 14px system-ui;" +
            "cursor:pointer;outline-offset:4px";
          button.onclick = view.action.run;
          container.append(button);
          view.own({ dispose: () => button.remove() });
        }
        addEventListener("pagehide", close);
        addEventListener("resize", resize);
        try {
          view.resize(innerWidth, innerHeight);
          if (fixed) {
            draw(0, 0);
            draw(1 / 60, 1.25);
            window.ready = true;
          } else loop(start);
        } catch (e) {
          resume(Effect.die(e));
        }
      });
    }),
  );
  Effect.runPromise(run).catch((e) => {
    const message =
      e instanceof AssetError
        ? assetFailure(e.url)
        : (shaderError ??
          "Could not draw the scene. Check WebGL 2 support and the scene code.");
    window.ready = false;
    window.failed = showDiagnostics(message);
    console.error(window.failed);
  });
}
