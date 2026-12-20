globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Saved prompts: typing "/" at the start of a word searches their names and descriptions; choosing one replaces only
// that "/query" with saved text in the composer. Nothing is sent: the Human edits and sends it. Each shortcut has a
// name and a body, stored whole by the host for every chat. Built-in shortcuts follow in their own section: they are
// request phrases in the UI language that the conductor reads once the Human sends them, so choosing one never changes
// the route, permissions or Goal. They are not stored, and a saved shortcut with the same name stays separate.
globalThis.AgentFactoryChat.promptShortcuts = function (host) {
  "use strict";

  // The composer input (chat/composer-settings/composer-input.js, design-main-chat 27.1) adds the app commands, Skills and custom commands
  // above the saved prompts, and "/rewind" lists the questions in this same menu.
  const { t, vscode, prompt, menu, isComposing, onDraftChanged, commands, chooseCommand, rewindPoints, rewindTo, components } = host;
  let shortcuts = [], loaded = false, open = false, query = "", scope = "all", trigger = null, active = 0, editing = null, status = "", pendingSave = null, rewinding = false;
  const TRIGGER = /(^|\s)\/([^\s/]*)$/;
  const BUILT_INS = ["planning", "interview", "migration", "lessons", "contract", "work", "workVerification", "pipeline", "goal", "testing"];

  function builtIns() {
    return BUILT_INS.map(key => ({ id: "builtin-" + key, key, builtIn: true, name: t("shortcuts.builtin." + key + ".name"),
      description: t("shortcuts.builtin." + key + ".description"), body: t("shortcuts.builtin." + key + ".body") }));
  }
  /** Saved matches first (prefix, then name), then built-in matches (prefix, then menu order); one keyboard order. */
  function matches() {
    if (rewinding) return (rewindPoints?.() || []).map(point => ({ ...point, rewind: true, id: point.runId }));
    const wanted = query.toLocaleLowerCase();
    const listed = scope === "custom" || scope === "builtin" || !commands ? [] : commands(query, Boolean(trigger && prompt.value.slice(0, trigger.start).trim()));
    if (scope === "commands") return listed;
    const custom = scope === "builtin" ? [] : shortcuts, fixed = scope === "custom" ? [] : builtIns();
    const found = item => [item.name, item.description || "", item.key || ""].some(text => text.toLocaleLowerCase().includes(wanted));
    const prefix = item => Number(!item.name.toLocaleLowerCase().startsWith(wanted));
    return [...listed, ...custom.filter(found).sort((a, b) => prefix(a) - prefix(b) || a.name.localeCompare(b.name)),
      ...fixed.filter(found).sort((a, b) => prefix(a) - prefix(b))];
  }
  function optionId(item) {
    if (item.rewind) return "prompt-rewind-" + item.runId;
    if (item.command) return "prompt-command-" + item.command + "-" + item.name.replace(/[^\w-]/g, "_");
    return item.builtIn ? "prompt-shortcut-" + item.id : "prompt-shortcut-option-" + item.id;
  }
  function el(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
  function close() {
    if (!open && !editing) return;
    open = false; editing = null; trigger = null; status = ""; active = 0; scope = "all"; rewinding = false;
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
    if (rewinding) return renderRewind();
    const list = matches();
    const heading = el("div", undefined, "prompt-shortcut-heading");
    heading.append(el("strong", t("shortcuts.prompt.title")));
    const add = el("button", t("shortcuts.prompt.add"), "prompt-shortcut-add maestro-button"); add.type = "button";
    add.addEventListener("mousedown", event => event.preventDefault());
    add.addEventListener("click", () => startEdit(null));
    // "관리" opens the Variables window on its prompt shortcut tab, as the "$" menu's opens its secure key tab.
    const manage = el("button", t("secureKeys.manage"), "prompt-shortcut-manage"); manage.type = "button";
    manage.addEventListener("mousedown", event => event.preventDefault());
    manage.addEventListener("click", () => { close(); vscode.postMessage({ type: "control.view.open", view: "secrets", section: "shortcuts" }); });
    heading.append(add, manage);
    menu.append(heading);
    const filters = el("div", undefined, "prompt-shortcut-filters");
    filters.setAttribute("role", "group");
    filters.setAttribute("aria-label", t("shortcuts.prompt.filter.label"));
    for (const [value, label] of [["all", "shortcuts.prompt.filter.all"], ...(commands ? [["commands", "composer.commands.group"]] : []), ["builtin", "shortcuts.prompt.builtin.group"], ["custom", "shortcuts.prompt.saved.group"]]) {
      const chip = el("button", t(label), "prompt-shortcut-filter"); chip.type = "button"; chip.dataset.filter = value;
      chip.setAttribute("aria-pressed", String(scope === value));
      // The draft keeps its focus; choosing a filter only changes which rows are listed.
      chip.addEventListener("mousedown", event => event.preventDefault());
      chip.addEventListener("click", () => { scope = value; active = 0; render(); });
      filters.append(chip);
    }
    menu.append(filters);
    if (status) { const s = el("p", status, "prompt-shortcut-status"); s.setAttribute("role", "status"); menu.append(s); }
    const listbox = el("ul", undefined, "prompt-shortcut-list");
    listbox.id = "prompt-shortcut-list";
    listbox.setAttribute("role", "listbox");
    listbox.setAttribute("aria-label", t("shortcuts.prompt.title"));
    prompt.setAttribute("aria-controls", listbox.id);
    const section = key => { const n = el("li", t(key), "prompt-shortcut-section"); n.setAttribute("role", "presentation"); listbox.append(n); };
    if (!loaded) {
      section("shortcuts.prompt.saved.group");
      const waiting = el("li", undefined, "prompt-shortcut-empty");
      globalThis.AgentFactoryLoading.mark(waiting, t("shortcuts.prompt.loading"));
      listbox.append(waiting);
    }
    if (!list.length) listbox.append(el("li", scope === "custom" && loaded && !shortcuts.length && !query ? t("shortcuts.prompt.noCustom") : t("shortcuts.prompt.noMatch", query), "prompt-shortcut-empty"));
    active = Math.min(active, Math.max(0, list.length - 1));
    const group = item => {
      if (item.command === "app") return "composer.commands.group";
      if (item.command) return "composer.skills.group";
      return item.builtIn ? "shortcuts.prompt.builtin.group" : "shortcuts.prompt.saved.group";
    };
    list.forEach((item, index) => {
      if (!list[index - 1] || group(list[index - 1]) !== group(item)) section(group(item));
      if (item.command) { listbox.append(commandRow(item, index)); return; }
      const row = el("li", undefined, "prompt-shortcut-option");
      row.id = optionId(item);
      if (item.builtIn) row.dataset.builtin = item.key;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === active));
      const choose = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", "/" + item.name), el("span", t(item.builtIn ? "shortcuts.prompt.builtin.group" : "shortcuts.prompt.saved.group"), "prompt-shortcut-source"));
      choose.append(title, el("span", item.description || item.body.split("\n", 1)[0], "prompt-shortcut-preview"));
      row.append(choose);
      row.addEventListener("mousedown", event => { if (!event.target.closest("button")) event.preventDefault(); });
      row.addEventListener("click", event => { if (!event.target.closest("button")) insert(item); });
      listbox.append(row);
      if (item.builtIn) return;
      const edit = el("button", t("shortcuts.prompt.edit"), "prompt-shortcut-action"); edit.type = "button";
      edit.setAttribute("aria-label", t("shortcuts.prompt.editNamed", item.name));
      edit.addEventListener("click", () => startEdit(item));
      row.append(edit);
    });
    menu.append(listbox);
    const selected = list[active];
    if (selected) prompt.setAttribute("aria-activedescendant", optionId(selected));
    else prompt.removeAttribute("aria-activedescendant");
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }
  /** One command row: "/name", its argument hint and source, the description; disabled with its reason in a ? tip. */
  function commandRow(item, index) {
    const row = el("li", undefined, "prompt-shortcut-option prompt-command-option");
    row.id = optionId(item);
    row.dataset.command = item.name;
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(index === active));
    if (item.reason) row.setAttribute("aria-disabled", "true");
    const choose = el("span", undefined, "prompt-shortcut-choose");
    const title = el("span", undefined, "prompt-shortcut-title");
    title.append(el("strong", "/" + item.name));
    if (item.argumentHint) title.append(el("span", item.argumentHint, "prompt-command-hint"));
    title.append(el("span", t("composer.commands.source." + item.command), "prompt-shortcut-source"));
    choose.append(title, el("span", item.description, "prompt-shortcut-preview"));
    row.append(choose);
    if (item.reason && components) row.append(components.helpTip(item.reason, { label: t("helpTip.label") }));
    row.addEventListener("mousedown", event => { if (!event.target.closest("button")) event.preventDefault(); });
    row.addEventListener("click", event => { if (!event.target.closest("button")) pickCommand(item, "Enter"); });
    return row;
  }
  function pickCommand(item, key) {
    const span = trigger;
    if (!span || prompt.value.slice(span.start, span.end) !== "/" + query) { close(); return; }
    const reason = chooseCommand(item, key, span);
    if (reason) { status = reason; render(); return; }
    if (!rewinding) close(); // "/rewind" keeps this menu open on its question list.
  }
  /** "/rewind": the questions of this chat, newest first; choosing one opens its rewind as the question's own button does. */
  function renderRewind() {
    const list = matches();
    const heading = el("div", undefined, "prompt-shortcut-heading");
    heading.append(el("strong", t("composer.command.rewind.title")));
    const listbox = el("ul", undefined, "prompt-shortcut-list");
    listbox.id = "prompt-shortcut-list";
    listbox.setAttribute("role", "listbox");
    listbox.setAttribute("aria-label", t("composer.command.rewind.title"));
    prompt.setAttribute("aria-controls", listbox.id);
    active = Math.min(active, Math.max(0, list.length - 1));
    list.forEach((item, index) => {
      const row = el("li", undefined, "prompt-shortcut-option prompt-rewind-option");
      row.id = optionId(item);
      row.dataset.rewind = item.runId;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === active));
      const choose = el("span", undefined, "prompt-shortcut-choose");
      choose.append(el("span", item.text, "prompt-shortcut-preview"));
      row.append(choose);
      row.addEventListener("mousedown", event => event.preventDefault());
      row.addEventListener("click", () => { rewindTo(item); close(); });
      listbox.append(row);
    });
    menu.append(heading, listbox);
    if (list[active]) prompt.setAttribute("aria-activedescendant", optionId(list[active]));
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }
  function openRewind() {
    editing = null; trigger = null; query = ""; active = 0; status = ""; rewinding = true; open = true;
    prompt.focus();
    render();
  }
  function startEdit(item) {
    editing = item ? { id: item.id, name: item.name, body: item.body, revision: item.revision, error: "" } : { id: crypto.randomUUID().replace(/-/g, ""), name: "", body: "", revision: 0, error: "" };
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
    form.append(nameLabel, bodyLabel, error, actions);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (pendingSave) return;
      // Empty values are explained; nothing else about the text is checked or changed.
      if (!editing.name.trim()) { editing.error = t("shortcuts.prompt.nameRequired"); render(); menu.querySelector("#prompt-shortcut-name")?.focus(); return; }
      if (!editing.body.trim()) { editing.error = t("shortcuts.prompt.bodyRequired"); render(); menu.querySelector("#prompt-shortcut-body")?.focus(); return; }
      pendingSave = { action: "save", id: editing.id };
      vscode.postMessage({ type: "promptShortcuts.save", shortcut: { id: editing.id, name: editing.name, body: editing.body, revision: editing.revision } });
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
    if ((event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || (event.key === "Tab" && !event.shiftKey)) {
      const item = list[active];
      if (item.rewind) { rewindTo(item); close(); }
      else if (item.command) pickCommand(item, event.key);
      else insert(item);
      return true;
    }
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
  prompt.addEventListener("click", function () { if (!rewinding) detect(); });
  prompt.addEventListener("blur", function () { setTimeout(function () { if (!menu.contains(document.activeElement) && !editing) close(); }, 0); });
  return { receive, close, openRewind, get open() { return open || Boolean(editing); } };
};
