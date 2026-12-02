// Empty state (static/css/base/components/loading.css), refactoring unit E12: one quiet line where a list would be.
// Loading indicators and skeletons are AgentFactoryLoading (static/js/loading-state.js), drawn with the same tokens.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  function emptyState(text, className) {
    const node = document.createElement("p");
    node.className = "af-empty" + (className ? " " + className : "");
    node.textContent = text ?? "";
    return node;
  }

  components.emptyState = emptyState;
})(globalThis);
