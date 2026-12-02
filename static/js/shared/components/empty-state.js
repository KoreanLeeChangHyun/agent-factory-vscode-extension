// Empty state (static/css/base/components/loading.css), refactoring unit E12: one quiet line where a list would be.
// Loading indicators and skeletons are AgentFactoryLoading (static/js/loading-state.js), drawn with the same tokens.
// An empty list may name the next step (Orca pattern 9, single-uiux G1): clear the search, write the first message.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  /** action: { label, onClick, ariaLabel } adds one quiet button after the text. */
  function emptyState(text, className, action) {
    const node = document.createElement("p");
    node.className = "af-empty" + (className ? " " + className : "");
    if (!action?.label) {
      node.textContent = text ?? "";
      return node;
    }
    const label = document.createElement("span");
    label.className = "af-empty-text";
    label.textContent = text ?? "";
    const button = document.createElement("button");
    button.type = "button";
    button.className = (components.buttonClass ? components.buttonClass("secondary", "small") : "af-button af-button--small") + " af-empty-action";
    button.textContent = action.label;
    if (action.ariaLabel) button.setAttribute("aria-label", action.ariaLabel);
    if (action.onClick) button.addEventListener("click", action.onClick);
    node.append(label, button);
    return node;
  }

  components.emptyState = emptyState;
})(globalThis);
