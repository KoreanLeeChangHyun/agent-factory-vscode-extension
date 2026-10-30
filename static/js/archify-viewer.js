(function () {
  "use strict";
  /**
   * Bridge between the pinned official Archify viewer and VS Code. It runs before the viewer's own scripts and never
   * changes them: it seeds the theme and the saved URL fragment, restores the saved camera once layout is stable,
   * reports camera/selection changes for this diagram, and turns the viewer's blob downloads into host save dialogs.
   */
  const vscode = acquireVsCodeApi();
  let config = {};
  try { config = JSON.parse(document.getElementById("agent-factory-archify").textContent) || {}; } catch {}
  const saved = config.state || null;

  // The viewer resolves its first theme from this key before painting; VS Code's theme decides it here.
  try { localStorage.setItem("archify-theme", config.theme === "light" ? "light" : "dark"); } catch {}
  // Focus, relation, route, reachability and lens selections live in the fragment the viewer reads on start.
  if (saved && typeof saved.hash === "string" && saved.hash) {
    try { history.replaceState(history.state, "", saved.hash); } catch {}
  }

  // Exports: the viewer creates a blob URL and clicks a download link, which VS Code webviews do not save.
  const blobs = new Map();
  const createObjectURL = URL.createObjectURL.bind(URL), revokeObjectURL = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = function (object) {
    const url = createObjectURL(object);
    if (object instanceof Blob) blobs.set(url, object);
    return url;
  };
  URL.revokeObjectURL = function (url) { blobs.delete(url); revokeObjectURL(url); };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const blob = this.download ? blobs.get(this.href) : undefined;
    if (!blob) { click.call(this); return; }
    const filename = this.download;
    void blob.arrayBuffer().then(data => vscode.postMessage({ type: "export", filename, data: new Uint8Array(data) }));
  };

  let active = false, timer = 0, last = "";
  /** The camera as zoom plus the diagram point at the panel centre, so a resized panel restores the same view. */
  function snapshot() {
    const view = window.Archify && window.Archify.view;
    const svg = document.querySelector(".diagram-container svg");
    const viewBox = svg && svg.viewBox && svg.viewBox.baseVal;
    if (!view || !viewBox || !(viewBox.width > 0) || !(viewBox.height > 0)) return undefined;
    const camera = view.state();
    const width = svg.clientWidth || 1, height = svg.clientHeight || 1;
    // Invert the viewer's translate/scale (origin 0 0) around the contained, centred diagram box.
    const fit = Math.min(width / viewBox.width, height / viewBox.height);
    const offsetX = (width - viewBox.width * fit) / 2, offsetY = (height - viewBox.height * fit) / 2;
    const round = value => Math.round(value * 100) / 100;
    return { hash: location.hash, camera: { scale: round(camera.scale), mode: camera.mode,
      cx: round(viewBox.x + ((width / 2 - camera.x) / camera.scale - offsetX) / fit),
      cy: round(viewBox.y + ((height / 2 - camera.y) / camera.scale - offsetY) / fit) } };
  }
  function send() {
    clearTimeout(timer); timer = 0;
    const state = active ? snapshot() : undefined;
    if (!state) return;
    const text = JSON.stringify(state);
    if (text === last) return;
    last = text;
    vscode.postMessage({ type: "view.state", state });
  }
  function report() { if (active && !timer) timer = setTimeout(send, 250); }
  const replaceState = history.replaceState.bind(history);
  history.replaceState = function (...args) { const result = replaceState(...args); report(); return result; };
  window.addEventListener("hashchange", report);
  window.addEventListener("pagehide", send);

  function vscodeTheme() {
    const classes = document.body.classList;
    return classes.contains("vscode-light") || classes.contains("vscode-high-contrast-light") ? "light" : "dark";
  }
  function syncTheme() {
    const archify = window.Archify;
    if (archify && archify.theme && document.documentElement.getAttribute("data-theme") !== vscodeTheme()) archify.theme.toggle();
  }

  const status = text => {
    const element = document.getElementById("agent-factory-status");
    if (!element) return;
    element.textContent = text || "";
    element.hidden = !text;
  };
  // The viewer treats any click outside a node as dismissal and resets its camera. Source, refresh and the findings are not
  // about the diagram, so their clicks stop here (window capture runs before the viewer's document listener) and keep the view.
  window.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target : null;
    // The findings are not about the diagram either; their line buttons are answered here.
    if (target && target.closest("#agent-factory-problems")) {
      event.stopPropagation();
      const line = target.closest(".af-problems-line");
      if (line) { send(); vscode.postMessage({ type: "reveal", line: Number(line.dataset.line), column: Number(line.dataset.column) || undefined }); }
      return;
    }
    const action = target ? target.closest("#agent-factory-source, #agent-factory-refresh") : null;
    if (!action) return;
    event.stopPropagation();
    send();
    vscode.postMessage({ type: action.id === "agent-factory-source" ? "source" : "refresh" });
  }, true);
  // A failed save keeps this diagram, dimmed under the findings, until the JSON renders again and replaces the page.
  function problems(message) {
    status("");
    let banner = document.getElementById("agent-factory-problems");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "agent-factory-problems";
      banner.className = "af-problems";
      banner.setAttribute("role", "alert");
      document.body.append(banner);
    }
    globalThis.AgentFactoryArchifyProblems.render(banner, { ...message, message: `${message.message || ""} 마지막으로 그린 도표를 흐리게 표시합니다.` }, () => {});
    document.body.classList.add("agent-factory-stale");
  }
  window.addEventListener("message", event => {
    const message = event.data;
    if (message && message.type === "theme") syncTheme();
    if (message && message.type === "loading") { send(); status("다시 그리는 중…"); }
    if (message && message.type === "error") problems(message);
  });

  document.addEventListener("DOMContentLoaded", () => {
    syncTheme();
    const archify = window.Archify;
    const container = document.querySelector(".diagram-container");
    const svg = container && container.querySelector("svg");
    if (!archify || !archify.view || !svg) return;
    const start = () => {
      // A camera the reader moved is put back exactly; the fragment above already restored the selection.
      const camera = saved && saved.camera;
      if (camera && camera.scale > 1.001) archify.view.centerAt(camera.cx, camera.cy, { scale: camera.scale, instant: true });
      active = true;
      last = JSON.stringify(snapshot());
      new MutationObserver(report).observe(svg, { attributes: true, attributeFilter: ["style", "data-view-scale"] });
    };
    const settle = () => requestAnimationFrame(() => requestAnimationFrame(start));
    if (typeof archify.waitForStableLayout === "function") {
      archify.waitForStableLayout({ snapshot: () => svg.clientWidth + "x" + svg.clientHeight, maximumFrames: 120 }).then(settle, settle);
    } else settle();
  });
})();
