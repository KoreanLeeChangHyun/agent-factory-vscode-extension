// Status line (static/css/base/components/status-line.css), refactoring unit E12: an icon box, the label one gap after
// it and quieter meta values. statusLine() builds one; setStatusLine() changes its parts in place.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  function part(className) {
    const node = document.createElement("span");
    node.className = className;
    return node;
  }

  /** options: { icon: Node|null, label: string, meta: string, className, role, tag } */
  function statusLine(options) {
    const settings = options || {};
    const line = document.createElement(settings.tag || "span");
    line.className = "af-status-line" + (settings.className ? " " + settings.className : "");
    if (settings.role) line.setAttribute("role", settings.role);
    const icon = part("af-status-line-icon");
    icon.setAttribute("aria-hidden", "true");
    const label = part("af-status-line-label");
    line.append(icon, label);
    setStatusLine(line, settings);
    return line;
  }

  /** Replaces the given parts only: an omitted key keeps its part; icon null or meta "" removes it. */
  function setStatusLine(line, options) {
    const settings = options || {};
    const icon = line.querySelector(".af-status-line-icon"), label = line.querySelector(".af-status-line-label");
    if ("icon" in settings) icon.replaceChildren(...(settings.icon ? [settings.icon] : []));
    if ("label" in settings) label.textContent = settings.label ?? "";
    if ("meta" in settings) {
      let meta = line.querySelector(".af-status-line-meta");
      if (!settings.meta) meta?.remove();
      else {
        if (!meta) { meta = part("af-status-line-meta"); line.append(meta); }
        meta.textContent = settings.meta;
      }
    }
    return line;
  }

  components.statusLine = statusLine;
  components.setStatusLine = setStatusLine;
})(globalThis);
