(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const status = document.getElementById("status"), diagram = document.getElementById("diagram"), image = document.getElementById("image");
  let current;
  document.getElementById("source").addEventListener("click", () => vscode.postMessage({ type: "source" }));
  document.getElementById("refresh").addEventListener("click", () => vscode.postMessage({ type: "refresh" }));
  function render(message) {
    image.src = globalThis.AgentFactoryArchifySvg(message).src;
    image.alt = message.title;
    document.getElementById("title").textContent = message.title;
    diagram.hidden = false;
    status.hidden = true;
  }
  window.addEventListener("message", event => {
    const message = event.data;
    if (message?.type === "theme" && current) { render(current); return; }
    if (message?.type === "diagram") {
      try { render(message); current = message; } catch (error) { current = undefined; status.textContent = String(error); status.className = "error"; status.hidden = false; diagram.hidden = true; }
      return;
    }
    if (message?.type === "loading" || message?.type === "error") {
      current = undefined;
      status.hidden = false;
      status.className = message.type === "error" ? "error" : "";
      status.textContent = message.type === "error" ? message.message : "도표를 준비하고 있습니다.";
      diagram.hidden = true;
    }
  });
  vscode.postMessage({ type: "ready" });
})();
