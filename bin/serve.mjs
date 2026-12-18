import { createServer } from "node:http";
import { watchFile, unwatchFile, readFileSync } from "node:fs";

function connect() {
  const events = new EventSource("/events");
  events.onmessage = (e) => {
    const message = JSON.parse(e.data);
    if (message.reload) location.reload();
    else {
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
      overlay.textContent = message.error;
      overlay.scrollTop = 0;
    }
  };
}
export async function serve(port, compile) {
  const clients = new Set(),
    watched = new Set();
  let html = "",
    error,
    timer,
    busy = false,
    dirty = false,
    closed = false;
  function changed() {
    clearTimeout(timer);
    timer = setTimeout(rebuild, 100);
  }
  async function rebuild() {
    if (closed) return;
    if (busy) {
      dirty = true;
      return;
    }
    busy = true;
    const next = new Set();
    try {
      const path = await compile((file) => {
        next.add(file);
        if (!watched.has(file)) {
          watched.add(file);
          watchFile(file, { interval: 150 }, changed);
        }
      });
      html = readFileSync(path, "utf8");
      error = undefined;
      for (const file of watched)
        if (!next.has(file)) {
          unwatchFile(file, changed);
          watched.delete(file);
        }
    } catch (e) {
      error = e.message;
      console.error(error);
    }
    for (const client of clients) send(client);
    busy = false;
    if (dirty) {
      dirty = false;
      changed();
    }
  }
  function send(res) {
    res.write(
      "data: " + JSON.stringify(error ? { error } : { reload: true }) + "\n\n",
    );
  }
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.url === "/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(": ready\n\n");
      clients.add(res);
      if (error) send(res);
      res.on("close", () => clients.delete(res));
    } else if (req.url?.split("?")[0] === "/") {
      res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" });
      res.end(
        (html || "<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Scene diagnostics</title><body>") +
          "<script>(" +
          connect.toString() +
          ")()</script>",
      );
    } else {
      res.writeHead(204);
      res.end();
    }
  });
  function close() {
    closed = true;
    clearTimeout(timer);
    for (const file of watched) unwatchFile(file, changed);
    for (const client of clients) client.end();
    server.close();
    server.closeAllConnections();
  }
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  await rebuild();
  if (!closed)
    server.listen(port, "127.0.0.1", () =>
      console.log("http://127.0.0.1:" + server.address().port),
    );
}
