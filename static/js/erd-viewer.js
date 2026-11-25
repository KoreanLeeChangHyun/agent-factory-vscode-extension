(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const viewport = document.getElementById("viewport"), image = document.getElementById("diagram");
  const status = document.getElementById("status"), problems = document.getElementById("problems");
  const reveal = (line, column) => vscode.postMessage({ type: "reveal", line, column });
  // A failed save keeps the last drawn ERD, dimmed under its findings, until the JSON renders again.
  function stale(message) {
    status.textContent = "";
    globalThis.AgentFactoryArchifyProblems.render(problems, message, reveal);
    problems.hidden = false;
    document.body.classList.toggle("af-stale", Boolean(preview));
  }
  let preview, size, scale = 1, x = 0, y = 0, drag;
  function transform() { image.style.transform = `translate(${x}px, ${y}px) scale(${scale})`; }
  function fit() {
    if (!size) return;
    scale = Math.min(1, (viewport.clientWidth - 32) / size.width, (viewport.clientHeight - 32) / size.height);
    scale = Math.max(.01, scale);
    x = (viewport.clientWidth - size.width * scale) / 2;
    y = (viewport.clientHeight - size.height * scale) / 2;
    transform();
  }
  function zoom(factor) {
    const next = Math.max(.01, Math.min(12, scale * factor));
    const cx = viewport.clientWidth / 2, cy = viewport.clientHeight / 2;
    x = cx - (cx - x) * next / scale; y = cy - (cy - y) * next / scale;
    scale = next; transform();
  }
  function draw(first = false) {
    if (!preview) return;
    const rendered = globalThis.AgentFactoryArchifySvg(preview);
    size = rendered.size;
    image.src = rendered.src; image.alt = preview.title;
    document.getElementById("title").textContent = preview.title;
    if (first) fit(); else transform();
  }
  document.getElementById("source").addEventListener("click", () => vscode.postMessage({ type: "source" }));
  document.getElementById("refresh").addEventListener("click", () => vscode.postMessage({ type: "refresh" }));
  document.getElementById("zoom-in").addEventListener("click", () => zoom(1.25));
  document.getElementById("zoom-out").addEventListener("click", () => zoom(1 / 1.25));
  document.getElementById("fit").addEventListener("click", fit);
  document.getElementById("export-svg").addEventListener("click", () => {
    if (!preview) return;
    const base64 = image.src.split(",")[1];
    const data = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    vscode.postMessage({ type: "export", filename: "erd.svg", data });
  });
  viewport.addEventListener("keydown", event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (["+", "=", "-", "0", "Home"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "0" || event.key === "Home") fit(); else zoom(event.key === "-" ? 1 / 1.25 : 1.25);
    }
  });
  viewport.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX - x, y: event.clientY - y };
    viewport.setPointerCapture(event.pointerId); viewport.focus();
  });
  viewport.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    x = event.clientX - drag.x; y = event.clientY - drag.y; transform();
  });
  const stop = event => { if (drag?.id === event.pointerId) drag = undefined; };
  viewport.addEventListener("pointerup", stop); viewport.addEventListener("pointercancel", stop);
  new ResizeObserver(() => { if (preview) fit(); }).observe(viewport);
  new MutationObserver(() => { if (preview) draw(); }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("message", event => {
    const message = event.data;
    if (message?.type === "diagram" && message.diagramType === "erd") {
      const first = !preview; preview = message;
      try { draw(first); status.textContent = ""; problems.hidden = true; document.body.classList.remove("af-stale"); }
      catch (error) { stale({ message: "도표를 그리지 못했습니다.", problems: [{ message: String(error) }] }); }
    } else if (message?.type === "theme") draw();
    else if (message?.type === "error") stale(message);
    // The tab's loading screen stays until the diagram or its findings are drawn.
    if (message?.type === "diagram" || message?.type === "error") globalThis.AgentFactoryPageLoader?.ready();
  });
  vscode.postMessage({ type: "ready" });
})();
