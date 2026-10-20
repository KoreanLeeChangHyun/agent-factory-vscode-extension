(function () {
  "use strict";
  /** Preparation and error page of the Archify editor; a rendered diagram replaces it with the official viewer. */
  const vscode = acquireVsCodeApi();
  const status = document.getElementById("status");
  document.getElementById("source").addEventListener("click", () => vscode.postMessage({ type: "source" }));
  document.getElementById("refresh").addEventListener("click", () => vscode.postMessage({ type: "refresh" }));
  window.addEventListener("message", event => {
    const message = event.data;
    if (message?.type === "loading" || message?.type === "error") {
      status.className = message.type === "error" ? "error" : "";
      status.textContent = message.type === "error" ? message.message : "도표를 준비하고 있습니다.";
    }
  });
  vscode.postMessage({ type: "ready" });
})();
