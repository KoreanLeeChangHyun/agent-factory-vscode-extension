(function () {
  "use strict";

  // Runs before the stylesheets so a late stylesheet never paints unstyled chat content.
  // Hidden content keeps its layout for measurement; only #boot-loader overrides the visibility.
  const root = document.documentElement;
  let revealed = false;
  root.style.visibility = "hidden";

  function reveal() {
    if (revealed) return;
    revealed = true;
    root.style.removeProperty("visibility");
    document.getElementById("boot-loader")?.remove();
  }

  if (document.readyState === "complete") reveal();
  else window.addEventListener("load", reveal, { once: true });
  // A stylesheet that never settles must not leave the chat blank.
  setTimeout(reveal, 5000);
})();
