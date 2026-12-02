// The one spinner (static/css/base/components/spinner.css), refactoring unit E12. It stands beside a text that already
// says what is in progress, so it is hidden from assistive technology unless it is given its own label.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  function spinner(options) {
    const { size, label } = options || {};
    const node = document.createElement("span");
    node.className = "af-spinner" + (size === "large" ? " af-spinner--large" : "");
    if (label) { node.setAttribute("role", "img"); node.setAttribute("aria-label", label); }
    else node.setAttribute("aria-hidden", "true");
    return node;
  }

  components.spinner = spinner;
})(globalThis);
