(function () {
  "use strict";
  /** Preparation and error page of the Archify editor; a rendered diagram replaces it with the official viewer. */
  const vscode = acquireVsCodeApi();
  const status = document.getElementById("status"), problems = document.getElementById("problems");
  const reveal = (line, column) => vscode.postMessage({ type: "reveal", line, column });
  document.getElementById("source").addEventListener("click", () => vscode.postMessage({ type: "source" }));
  document.getElementById("refresh").addEventListener("click", () => vscode.postMessage({ type: "refresh" }));
  window.addEventListener("message", event => {
    const message = event.data;
    if (message?.type === "loading") { status.hidden = false; problems.hidden = true; }
    if (message?.type === "error") {
      globalThis.AgentFactoryArchifyProblems.render(problems, message, reveal);
      status.hidden = true; problems.hidden = false;
      // A rendered diagram replaces this page; its findings end the tab's loading screen here.
      globalThis.AgentFactoryPageLoader?.ready();
    }
  });
  vscode.postMessage({ type: "ready" });
})();
