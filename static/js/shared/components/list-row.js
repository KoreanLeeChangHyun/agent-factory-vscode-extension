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

  /** options: { mark, label, title, note, meta, metaNode, unread, unreadLabel, selected, tip, key, lines } — a button with role
   * option; `lines: 2` lets the title take two lines before its ellipsis, for titles told apart by their end. `note` is a
   * quiet text or node after the title that gives way first when the row is narrow (a helper's step now, helper screen A). */
  function listRow(options) {
    const settings = options || {};
    const row = document.createElement("button");
    row.type = "button";
    row.className = "af-list-row" + (settings.lines === 2 ? " af-list-row--two-lines" : "");
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(Boolean(settings.selected)));
    if (settings.key) row.dataset.key = settings.key;
    if (settings.unread) row.dataset.unread = "true";
    if (settings.mark) row.append(settings.mark);
    if (settings.label) row.append(part("af-list-row-label", settings.label));
    row.append(part("af-list-row-title", settings.title));
    if (settings.note) {
      const note = typeof settings.note === "string" ? part("", settings.note) : settings.note;
      note.classList.add("af-list-row-note");
      row.append(note);
    }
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


  // Tree items (helper screens HT, H7): the ARIA a custom tree's rows need, set in one place so every tree (the control
  // center's work tree first) tells a screen reader the same thing — each row's level, its place among its siblings and
  // how many siblings there are (WAI-ARIA tree view pattern). An attribute is written only when its value changes, so a
  // repaint with the same rows invalidates nothing. Rows keep their own content and keyboard handling.
  //   treeSet(rows, level)  the rows are one sibling set, in reading order, at `level` (1-based)
  //   treeItem(row, { level, position, size, expanded })  one row; `expanded` true/false for a row that folds, undefined
  //                        for a leaf (the attribute is removed)
  const setTreeAttribute = (element, name, value) => {
    if (value === undefined) { if (element.hasAttribute(name)) element.removeAttribute(name); return; }
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  };
  function treeItem(row, options) {
    const { level, position, size, expanded } = options || {};
    setTreeAttribute(row, "role", "treeitem");
    setTreeAttribute(row, "aria-level", String(level));
    setTreeAttribute(row, "aria-posinset", String(position));
    setTreeAttribute(row, "aria-setsize", String(size));
    setTreeAttribute(row, "aria-expanded", expanded === undefined ? undefined : String(Boolean(expanded)));
    return row;
  }
  function treeSet(rows, level) {
    const items = rows.filter(Boolean);
    items.forEach((row, index) => {
      const expanded = row.hasAttribute("aria-expanded") ? row.getAttribute("aria-expanded") === "true" : undefined;
      treeItem(row, { level, position: index + 1, size: items.length, expanded });
    });
    return items;
  }
  components.listRow = listRow;
  components.treeItem = treeItem;
  components.treeSet = treeSet;
})(globalThis);
