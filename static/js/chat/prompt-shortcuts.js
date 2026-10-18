globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Saved prompts: typing "/" at the start of a word searches their names and descriptions; choosing one replaces only
// that "/query" with saved text in the composer. Nothing is sent: the Human edits and sends it. Each shortcut has a
// name, an optional description and a body, stored whole by the host for every chat.
globalThis.AgentFactoryChat.promptShortcuts = function (host) {
  "use strict";

  const { t, vscode, prompt, menu, isComposing, onDraftChanged } = host;
  let shortcuts = [], loaded = false, open = false, query = "", trigger = null, active = 0, editing = null, status = "", pendingSave = null;
  const TRIGGER = /(^|\s)\/([^\s/]*)$/;

  function matches() {
    const wanted = query.toLocaleLowerCase();
    return shortcuts.filter(item => item.name.toLocaleLowerCase().includes(wanted) || (item.description || "").toLocaleLowerCase().includes(wanted))
      .sort((a, b) => Number(!a.name.toLocaleLowerCase().startsWith(wanted)) - Number(!b.name.toLocaleLowerCase().startsWith(wanted)) || a.name.localeCompare(b.name));
  }
  function el(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
  function close() {
    if (!open && !editing) return;
    open = false; editing = null; trigger = null; status = "";
    menu.hidden = true; menu.replaceChildren();
    prompt.removeAttribute("aria-activedescendant");
    prompt.removeAttribute("aria-controls");
    prompt.setAttribute("aria-expanded", "false");
  }
  /** Find a "/query" that ends at the caret; built-in or typed "/words" still send as text when nothing is chosen. */
  function detect() {
    if (prompt.selectionStart !== prompt.selectionEnd) return close();
    const before = prompt.value.slice(0, prompt.selectionStart);
    const found = TRIGGER.exec(before);
    if (!found) return editing ? undefined : close();
    trigger = { start: before.length - found[2].length - 1, end: prompt.selectionStart };
    if (query !== found[2]) active = 0;
    query = found[2];
    open = true; editing = null;
    if (!loaded) vscode.postMessage({ type: "promptShortcuts.list" });
    render();
  }
  /** Replace exactly the "/query" span; the rest of the draft and the attachments stay as they are. */
  function insert(item) {
    const span = trigger;
    if (!span || prompt.value.slice(span.start, span.end) !== "/" + query) { close(); return; }
    prompt.focus();
    prompt.setSelectionRange(span.start, span.end);
    // execCommand keeps native undo; setRangeText is the fallback.
    if (!document.execCommand("insertText", false, item.body)) {
      prompt.setRangeText(item.body, span.start, span.end, "end");
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
    }
    close();
    onDraftChanged();
  }
  function render() {
    menu.replaceChildren();
    menu.hidden = false;
    menu.classList.toggle("is-editing", Boolean(editing));
    fit();
    prompt.setAttribute("aria-expanded", "true");
    if (editing) return renderEditor();
    const list = matches();
    const heading = el("div", undefined, "prompt-shortcut-heading");
    heading.append(el("strong", t("shortcuts.prompt.title")));
    const add = el("button", t("shortcuts.prompt.add"), "prompt-shortcut-add"); add.type = "button";
    add.addEventListener("mousedown", event => event.preventDefault());
    add.addEventListener("click", () => startEdit(null));
    heading.append(add);
    menu.append(heading);
    if (status) { const s = el("p", status, "prompt-shortcut-status"); s.setAttribute("role", "status"); menu.append(s); }
    const listbox = el("ul", undefined, "prompt-shortcut-list");
    listbox.id = "prompt-shortcut-list";
    listbox.setAttribute("role", "listbox");
    listbox.setAttribute("aria-label", t("shortcuts.prompt.title"));
    prompt.setAttribute("aria-controls", listbox.id);
    if (!loaded) listbox.append(el("li", t("shortcuts.prompt.loading"), "prompt-shortcut-empty"));
    else if (!shortcuts.length) listbox.append(el("li", t("shortcuts.prompt.none"), "prompt-shortcut-empty"));
    else if (!list.length) listbox.append(el("li", t("shortcuts.prompt.noMatch", query), "prompt-shortcut-empty"));
    active = Math.min(active, Math.max(0, list.length - 1));
    list.forEach((item, index) => {
      const row = el("li", undefined, "prompt-shortcut-option");
      row.id = "prompt-shortcut-option-" + item.id;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === active));
      const choose = el("span", undefined, "prompt-shortcut-choose");
      choose.append(el("strong", "/" + item.name), el("span", item.description || item.body.split("\n", 1)[0], "prompt-shortcut-preview"));
      row.append(choose);
      row.addEventListener("mousedown", event => { if (!event.target.closest("button")) event.preventDefault(); });
      row.addEventListener("click", event => { if (!event.target.closest("button")) insert(item); });
      const edit = el("button", t("shortcuts.prompt.edit"), "prompt-shortcut-action"); edit.type = "button";
      edit.setAttribute("aria-label", t("shortcuts.prompt.editNamed", item.name));
      edit.addEventListener("click", () => startEdit(item));
      row.append(edit);
      listbox.append(row);
    });
    menu.append(listbox);
    const selected = list[active];
    if (selected) prompt.setAttribute("aria-activedescendant", "prompt-shortcut-option-" + selected.id);
    else prompt.removeAttribute("aria-activedescendant");
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }
  function startEdit(item) {
    editing = item ? { id: item.id, name: item.name, description: item.description || "", body: item.body, revision: item.revision, error: "" } : { id: crypto.randomUUID().replace(/-/g, ""), name: "", description: "", body: "", revision: 0, error: "" };
    open = true;
    render();
    menu.querySelector("#prompt-shortcut-name")?.focus();
  }
  function fit() {
    if (!menu.hidden) menu.style.setProperty("--prompt-shortcut-available-height", Math.max(0, menu.getBoundingClientRect().bottom - 8) + "px");
  }
  function renderEditor() {
    const form = el("form", undefined, "prompt-shortcut-editor");
    form.setAttribute("aria-label", t(editing.revision ? "shortcuts.prompt.editTitle" : "shortcuts.prompt.addTitle"));
    prompt.removeAttribute("aria-activedescendant");
    prompt.removeAttribute("aria-controls");
    prompt.setAttribute("aria-expanded", "false");
    form.append(el("strong", t(editing.revision ? "shortcuts.prompt.editTitle" : "shortcuts.prompt.addTitle")));
    const nameLabel = el("label", t("shortcuts.prompt.name"));
    const name = el("input"); name.id = "prompt-shortcut-name"; name.type = "text"; name.value = editing.name; name.autocomplete = "off";
    name.disabled = Boolean(pendingSave);
    name.addEventListener("input", () => { editing.name = name.value; });
    nameLabel.append(name);
    const descriptionLabel = el("label", t("shortcuts.prompt.description"));
    const description = el("input"); description.id = "prompt-shortcut-description"; description.type = "text"; description.value = editing.description;
    description.disabled = Boolean(pendingSave);
    description.addEventListener("input", () => { editing.description = description.value; });
    descriptionLabel.append(description);
    const bodyLabel = el("label", t("shortcuts.prompt.body"));
    const body = el("textarea"); body.id = "prompt-shortcut-body"; body.rows = 4; body.value = editing.body;
    body.disabled = Boolean(pendingSave);
    body.addEventListener("input", () => { editing.body = body.value; });
    bodyLabel.append(body);
    const error = el("p", editing.error, "prompt-shortcut-error"); error.setAttribute("role", "alert"); error.hidden = !editing.error;
    const actions = el("div", undefined, "prompt-shortcut-actions");
    const save = el("button", t("shortcuts.prompt.save"), "prompt-shortcut-save"); save.type = "submit"; save.disabled = Boolean(pendingSave);
    const cancel = el("button", t("shortcuts.prompt.cancel")); cancel.type = "button";
    cancel.disabled = Boolean(pendingSave);
    cancel.addEventListener("click", () => { editing = null; prompt.focus(); detect(); });
    actions.append(save, cancel);
    if (editing.revision) {
      const remove = el("button", editing.confirmDelete ? t("shortcuts.prompt.deleteConfirm") : t("shortcuts.prompt.delete"), "prompt-shortcut-delete"); remove.type = "button";
      remove.disabled = Boolean(pendingSave);
      remove.addEventListener("click", () => {
        if (!editing.confirmDelete) { editing.confirmDelete = true; render(); menu.querySelector(".prompt-shortcut-delete")?.focus(); return; }
        pendingSave = { action: "delete", id: editing.id };
        vscode.postMessage({ type: "promptShortcuts.delete", id: editing.id, revision: editing.revision });
        render();
      });
      actions.append(remove);
    }
    form.append(nameLabel, descriptionLabel, bodyLabel, error, actions);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (pendingSave) return;
      // Empty values are explained; nothing else about the text is checked or changed.
      if (!editing.name.trim()) { editing.error = t("shortcuts.prompt.nameRequired"); render(); menu.querySelector("#prompt-shortcut-name")?.focus(); return; }
      if (!editing.body.trim()) { editing.error = t("shortcuts.prompt.bodyRequired"); render(); menu.querySelector("#prompt-shortcut-body")?.focus(); return; }
      pendingSave = { action: "save", id: editing.id };
      vscode.postMessage({ type: "promptShortcuts.save", shortcut: { id: editing.id, name: editing.name, description: editing.description, body: editing.body, revision: editing.revision } });
      render();
    });
    menu.append(form);
  }
  function receive(message) {
    shortcuts = Array.isArray(message.shortcuts) ? message.shortcuts : shortcuts;
    loaded = true;
    status = message.error && !message.action ? message.error : "";
    // Broadcast list updates must not replace a form while its text and caret are being edited.
    if (editing && !(pendingSave && message.id === pendingSave.id && message.action === pendingSave.action)) return;
    if (pendingSave && message.id === pendingSave.id && message.action === pendingSave.action) {
      const done = pendingSave; pendingSave = null;
      // A response after Escape must update the saved list without reopening a dismissed editor.
      if (!editing || editing.id !== done.id) { if (open || editing) render(); return; }
      if (message.error) { if (editing) { editing.error = message.error; editing.confirmDelete = false; } }
      else {
        // Saved or deleted: the edited text was stored whole; return to the list for this "/" position.
        status = "";
        editing = null;
        const before = prompt.value.slice(0, prompt.selectionStart);
        if (TRIGGER.test(before)) { prompt.focus(); detect(); return; }
        open = true; trigger = null; render();
        return;
      }
    }
    if (open || editing) render();
  }
  function keydown(event) {
    if (!open || editing || isComposing(event)) return false;
    const list = matches();
    if (event.key === "Escape") { close(); return true; }
    if (!list.length) return false; // Enter keeps sending what was typed, including "/words" that match nothing.
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { active = (active + (event.key === "ArrowDown" ? 1 : list.length - 1)) % list.length; render(); return true; }
    if ((event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || (event.key === "Tab" && !event.shiftKey)) { insert(list[active]); return true; }
    return false;
  }
  document.addEventListener("pointerdown", event => {
    if (open && !editing && event.target !== prompt && !menu.contains(event.target)) close();
  });
  document.addEventListener("keydown", event => {
    if (editing && event.key === "Escape" && !isComposing(event)) {
      event.preventDefault(); event.stopImmediatePropagation(); close(); prompt.focus();
    }
  }, true);
  window.addEventListener("resize", fit);
  new ResizeObserver(fit).observe(menu.parentElement);
  prompt.setAttribute("aria-autocomplete", "list");
  prompt.setAttribute("aria-expanded", "false");
  prompt.addEventListener("keydown", function (event) {
    if (keydown(event)) { event.preventDefault(); event.stopImmediatePropagation(); event.stopPropagation(); }
  }, true);
  prompt.addEventListener("input", function (event) { if (!event.isComposing) detect(); });
  prompt.addEventListener("compositionend", function () { setTimeout(detect, 0); });
  prompt.addEventListener("click", detect);
  prompt.addEventListener("blur", function () { setTimeout(function () { if (!menu.contains(document.activeElement) && !editing) close(); }, 0); });
  return { receive, close, get open() { return open || Boolean(editing); } };
};
