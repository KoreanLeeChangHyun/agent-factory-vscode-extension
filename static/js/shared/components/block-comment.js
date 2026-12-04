// Block comment (static/css/base/components/block-comment.css), single-uiux package Q (Orca pattern 6): a comment on
// one paragraph, list item, table row or code block of an answer, gathered above the composer and sent as the next
// message. This file draws the pieces: the small comment action beside a block, the comment editor that opens under it,
// and the gathered list with edit and remove. chat/timeline/block-comments.js decides where they go and what is sent.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});
  const SVG = "http://www.w3.org/2000/svg";
  const ICONS = {
    comment: "M4 5h16v10H9l-5 4V5Z M12 7.5v5 M9.5 10h5",
    edit: "M15.5 4.5l4 4L9 19H5v-4L15.5 4.5Z",
    remove: "M6 6l12 12 M18 6 6 18"
  };

  function icon(name) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.classList.add("af-comment-icon");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", ICONS[name]);
    svg.append(path);
    return svg;
  }

  function iconAction(name, label, onClick, className) {
    const make = components.iconButton;
    const settings = { icon: icon(name), ariaLabel: label, onClick, className };
    if (make) return make(settings);
    const node = document.createElement("button");
    node.type = "button";
    node.className = "af-icon-button" + (className ? " " + className : "");
    node.setAttribute("aria-label", label);
    node.title = label;
    node.append(settings.icon);
    if (onClick) node.addEventListener("click", onClick);
    return node;
  }

  function textAction(label, variant, onClick) {
    if (components.button) return components.button({ label, variant, size: "small", onClick });
    const node = document.createElement("button");
    node.type = "button";
    node.className = "af-button af-button--small" + (variant === "primary" ? " af-button--primary" : "");
    node.textContent = label;
    node.addEventListener("click", onClick);
    return node;
  }

  /** The one-line excerpt of a quoted block: its first non-empty line. The full text is the tooltip. */
  function excerpt(quote) {
    const node = document.createElement("span");
    node.className = "af-comment-quote";
    const text = String(quote || "");
    const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
    // A table row is quoted under its header: the excerpt is the row itself.
    node.textContent = (lines[0]?.startsWith("|") ? lines.at(-1) : lines.find(line => !line.startsWith("```"))) || text.trim();
    node.title = text;
    return node;
  }

  /** The action shown beside a block on hover or keyboard focus. options: { label, onClick } */
  function commentTrigger(options) {
    const node = iconAction("comment", options.label, options.onClick, "af-comment-trigger");
    node.tabIndex = options.tabIndex ?? 0;
    return node;
  }

  /**
   * The editor that opens under a block. options: { quote, value, label, submitLabel, cancelLabel, onSubmit(text),
   * onCancel() }. Ctrl/Cmd+Enter submits, Escape cancels; empty text cancels.
   */
  function commentEditor(options) {
    const node = document.createElement("div");
    node.className = "af-comment-editor";
    if (options.quote !== undefined) node.append(excerpt(options.quote));
    const input = document.createElement("textarea");
    input.className = "af-comment-input";
    input.rows = 2;
    input.value = options.value || "";
    input.setAttribute("aria-label", options.label);
    input.placeholder = options.label;
    const actions = document.createElement("div");
    actions.className = "af-comment-actions";
    const submit = () => {
      const text = input.value.trim();
      if (text) options.onSubmit(text); else options.onCancel();
    };
    actions.append(textAction(options.submitLabel, "primary", submit), textAction(options.cancelLabel, "secondary", () => options.onCancel()));
    input.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); options.onCancel(); }
      else if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) { event.preventDefault(); event.stopPropagation(); submit(); }
    });
    node.append(input, actions);
    node.focusInput = () => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); };
    return node;
  }

  /**
   * The gathered comments above the composer. options: { title, items: [{ quote, text, source }], labels: { edit, remove,
   * save, cancel, comment }, onEdit(index, text), onRemove(index) }. Nothing folds: every comment is one entry.
   */
  function commentList(options) {
    const node = document.createElement("section");
    node.className = "af-comment-list";
    node.setAttribute("aria-label", options.title);
    const head = document.createElement("div");
    head.className = "af-comment-list-head";
    head.textContent = options.title;
    node.append(head);
    const list = document.createElement("ol");
    list.className = "af-comment-entries";
    for (const [index, item] of options.items.entries()) {
      const entry = document.createElement("li");
      entry.className = "af-comment-entry";
      const body = document.createElement("div");
      body.className = "af-comment-entry-body";
      const quote = excerpt(item.quote);
      if (item.source) quote.prepend(Object.assign(document.createElement("span"), { className: "af-comment-source", textContent: item.source }));
      const text = document.createElement("p");
      text.className = "af-comment-text";
      text.textContent = item.text;
      body.append(quote, text);
      const actions = document.createElement("div");
      actions.className = "af-comment-entry-actions";
      const edit = iconAction("edit", options.labels.edit, () => {
        const editor = commentEditor({ value: item.text, label: options.labels.comment, submitLabel: options.labels.save, cancelLabel: options.labels.cancel,
          onSubmit: value => options.onEdit(index, value),
          onCancel: () => { editor.replaceWith(text); actions.hidden = false; edit.focus(); } });
        text.replaceWith(editor);
        actions.hidden = true;
        editor.focusInput();
      });
      actions.append(edit, iconAction("remove", options.labels.remove, () => options.onRemove(index)));
      entry.append(body, actions);
      list.append(entry);
    }
    node.append(list);
    return node;
  }

  components.commentTrigger = commentTrigger;
  components.commentEditor = commentEditor;
  components.commentList = commentList;
})(globalThis);
