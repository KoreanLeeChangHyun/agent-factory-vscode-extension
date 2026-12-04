// List row (static/css/base/components/list-row.css), single-uiux L: one selectable line of a list — a state mark, a
// short label that never wraps, a one-line title that ends in an ellipsis (the whole title is its tip), a quiet meta value
// and an unread mark (Orca patterns 2 and 8). The list it sits in is a listbox; the caller handles selection.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  function part(className, text) {
    const node = document.createElement("span");
    node.className = className;
    node.textContent = text ?? "";
    return node;
  }

  /** options: { mark, label, title, meta, metaNode, unread, unreadLabel, selected, tip, key } — a button with role option. */
  function listRow(options) {
    const settings = options || {};
    const row = document.createElement("button");
    row.type = "button";
    row.className = "af-list-row";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(Boolean(settings.selected)));
    if (settings.key) row.dataset.key = settings.key;
    if (settings.unread) row.dataset.unread = "true";
    if (settings.mark) row.append(settings.mark);
    if (settings.label) row.append(part("af-list-row-label", settings.label));
    row.append(part("af-list-row-title", settings.title));
    const meta = settings.metaNode || (settings.meta ? part("", settings.meta) : undefined);
    if (meta) { meta.classList.add("af-list-row-meta"); row.append(meta); }
    if (settings.unread) {
      const unread = components.statusDot({ tone: "active", pulse: false, label: settings.unreadLabel });
      unread.classList.add("af-list-row-unread");
      row.append(unread);
    }
    row.title = settings.tip || settings.title || "";
    return row;
  }

  components.listRow = listRow;
})(globalThis);
