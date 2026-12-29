// Self-contained so the dev server can also inline it before the first
// successful compile, when there is no scene bundle to load.
export function showDiagnostics(message) {
  let overlay = document.getElementById("diagnostics");
  if (!overlay) {
    overlay = document.createElement("pre");
    overlay.id = "diagnostics";
    overlay.setAttribute("role", "alert");
    overlay.setAttribute("aria-label", "Scene diagnostics");
    overlay.tabIndex = 0;
    overlay.style.cssText =
      "position:fixed;inset:0;margin:0;background:#190e20f5;color:#ffd7ab;" +
      "padding:clamp(16px,4vw,48px);border-top:4px solid #ef946b;overflow:auto;" +
      "white-space:pre-wrap;overflow-wrap:anywhere;outline-offset:-5px;" +
      "font:14px/1.6 ui-monospace,monospace;tab-size:2;z-index:999";
    document.body.append(overlay);
  }
  // The preview can finish mounting controls after a compiler error arrives.
  const scene = document.querySelector("main");
  if (scene) scene.inert = true;
  overlay.textContent = message
    .replace(/(?:[a-z][\w+.-]*:)?\/\/[^\s"'<>]+/gi, "[URL]")
    .replace(/^[ \t]+at .*/gm, "")
    .trim();
  overlay.scrollTop = 0;
  overlay.focus();
  return overlay.textContent;
}
