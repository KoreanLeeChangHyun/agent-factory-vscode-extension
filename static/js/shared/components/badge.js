// Badge (static/css/base/components/badge.css), refactoring unit E12: a short count, state or mark beside a title.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  /** options: { tone: neutral|active|success|attention|error, title, className } */
  function badge(text, options) {
    const settings = options || {};
    const node = document.createElement("span");
    node.className = "af-badge" + (settings.className ? " " + settings.className : "");
    if (settings.tone) node.dataset.tone = settings.tone;
    if (settings.title) node.title = settings.title;
    node.textContent = text ?? "";
    return node;
  }

  components.badge = badge;
})(globalThis);
