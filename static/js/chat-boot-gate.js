(function () {
  "use strict";

  // Runs before the stylesheets so a late stylesheet never paints unstyled chat content.
  // Hidden content keeps its layout for measurement; the host's loading screen (#af-page-loader, injected by
  // src/infrastructure/vscode/webview-loading.ts) overrides the visibility and stays until the first data is drawn.
  const root = document.documentElement;
  let revealed = false;
  root.style.visibility = "hidden";

  function reveal() {
    if (revealed) return;
    revealed = true;
    root.style.removeProperty("visibility");
  }

  if (document.readyState === "complete") reveal();
  else window.addEventListener("load", reveal, { once: true });
  // The page's scripts run after its stylesheets, so drawn first data is styled: show it even if an image is still loading.
  document.addEventListener("af-page-ready", reveal, { once: true });
  // A stylesheet that never settles must not leave the chat blank.
  setTimeout(reveal, 5000);
})();
