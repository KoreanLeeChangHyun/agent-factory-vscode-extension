(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const language = globalThis.AgentFactoryI18n.locale("auto", document.documentElement.dataset.hostLanguage);
  const t = (key, ...args) => globalThis.AgentFactoryI18n.format(key, language, ...args);
  globalThis.AgentFactoryI18n.apply(document, language);
  document.title = t("secretManager.title");

  // The key is also the environment variable name a command receives (same rule as the chat's secure input).
  const keyPattern = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
  const rows = document.getElementById("secret-rows");
  const empty = document.getElementById("secret-empty");
  const count = document.getElementById("secret-count");
  const feedback = document.getElementById("secret-feedback");
  const addForm = document.getElementById("secret-add");
  const addName = document.getElementById("secret-add-name");
  const addValue = document.getElementById("secret-add-value");
  const addSubmit = document.getElementById("secret-add-submit");
  // The year shows only when it is not the current one, so the table fits a narrow editor.
  const dates = new Intl.DateTimeFormat(language, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const datesWithYear = new Intl.DateTimeFormat(language, { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const waiting = new Map();
  /** The tab's loading screen stays until both lists, and so both tab counts, are drawn. */
  const loaded = { secrets: false, shortcuts: false };
  function readyWhenLoaded() {
    if (loaded.secrets && loaded.shortcuts) globalThis.AgentFactoryPageLoader?.ready();
  }
  let entries = [];
  /** The one row being edited: { name, mode: "replace" | "delete" }. */
  let editing = null;

  window.addEventListener("message", function (event) {
    const message = event.data;
    if (!message || typeof message.type !== "string") return;
    if (message.type === "secret.entries") {
      entries = Array.isArray(message.entries) ? message.entries : [];
      if (editing && !entries.some(entry => entry.name === editing.name)) editing = null;
      render();
      loaded.secrets = true;
      readyWhenLoaded();
      return;
    }
    if (message.type === "promptShortcuts.result") {
      shortcutTab.receive(message);
      loaded.shortcuts = true;
      readyWhenLoaded();
      return;
    }
    if (message.type === "variables.section") {
      select(message.section, false);
      return;
    }
    if (message.type === "secret.deleted" && message.failed) {
      show(t("secretManager.deleteFailed", message.name));
      return;
    }
    const waiter = waiting.get(message.id);
    if (!waiter || waiter.type !== message.type) return;
    waiting.delete(message.id);
    waiter.resolve(message);
  });

  function expect(id, type) {
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () { waiting.delete(id); reject(new Error("timeout")); }, 30_000);
      waiting.set(id, { type, resolve: function (message) { clearTimeout(timer); resolve(message); } });
    });
  }
  /** Seals the value with a one-time host key; the page never keeps it after sending. */
  async function store(name, value) {
    const id = crypto.randomUUID();
    const challenge = expect(id, "secret.challenge");
    vscode.postMessage({ type: "secret.prepare", id });
    const sealed = await globalThis.AgentFactorySealForHost((await challenge).publicKey, value);
    const stored = expect(id, "secret.stored");
    vscode.postMessage({ type: "secret.store", id, name, key: sealed.key, iv: sealed.iv, data: sealed.data });
    if ((await stored).failed) throw new Error("failed");
  }

  function show(text, target) {
    feedback.textContent = text;
    feedback.hidden = false;
    target?.focus();
  }
  function hide() {
    feedback.hidden = true;
  }
  function time(value) {
    if (!Number.isFinite(value)) return "";
    const date = new Date(value);
    return (date.getFullYear() === new Date().getFullYear() ? dates : datesWithYear).format(date);
  }
  function button(label, className, action) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = className;
    element.textContent = label;
    element.addEventListener("click", action);
    return element;
  }
  const ICONS = {
    edit: "M11.2 2.3a1.5 1.5 0 0 1 2.1 2.1L5.5 12.2l-2.8.7.7-2.8 7.8-7.8zM10 3.5l2.5 2.5",
    replace: "M8.5 2.5a3 3 0 1 1 2.1 5.1L9 9.2H7.5v1.5H6v1.5H3.5V9.7l3.9-3.9a3 3 0 0 1 1.1-3.3zM10.75 4.5h.01",
    delete: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.75 7v4M9.25 7v4"
  };
  function iconButton(kind, label, action) {
    const element = button("", "secret-icon", action);
    element.title = label;
    element.setAttribute("aria-label", label);
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", ICONS[kind]);
    icon.append(path);
    element.append(icon);
    return element;
  }

  function render() {
    count.textContent = entries.length ? String(entries.length) : "";
    empty.hidden = entries.length > 0;
    rows.replaceChildren(...entries.flatMap(row));
    updateAddLabel();
  }
  function row(entry) {
    const tr = document.createElement("tr");
    tr.dataset.name = entry.name;
    const name = document.createElement("td");
    name.className = "secret-name";
    name.textContent = entry.name;
    name.draggable = true;
    name.addEventListener("dragstart", function (event) {
      if (!event.dataTransfer || !keyPattern.test(entry.name)) { event.preventDefault(); return; }
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData("application/x-agent-factory-secure-key", JSON.stringify({ name: entry.name }));
      event.dataTransfer.setData("text/plain", t("secureInput.reference", entry.name));
    });
    const storedAt = document.createElement("td");
    storedAt.className = "secret-time";
    storedAt.textContent = time(entry.storedAt);
    const usedAt = document.createElement("td");
    usedAt.className = "secret-time";
    usedAt.textContent = Number.isFinite(entry.usedAt) ? time(entry.usedAt) : t("secretManager.never");
    if (!Number.isFinite(entry.usedAt)) usedAt.classList.add("secret-muted");
    const actions = document.createElement("td");
    actions.className = "secret-actions";
    const open = function (mode) { editing = editing?.name === entry.name && editing.mode === mode ? null : { name: entry.name, mode }; hide(); render(); focusEditing(); };
    actions.append(iconButton("replace", t("secretManager.replace"), function () { open("replace"); }),
      iconButton("delete", t("secretManager.delete"), function () { open("delete"); }));
    tr.append(name, storedAt, usedAt, actions);
    if (editing?.name !== entry.name) return [tr];
    // Replacing or confirming opens a full-width row under the key, so the table never widens.
    tr.classList.add("secret-editing", editing.mode === "delete" ? "secret-deleting" : "secret-replacing");
    const detail = document.createElement("tr");
    detail.className = "secret-detail";
    detail.dataset.detailFor = entry.name;
    const cell = document.createElement("td");
    cell.colSpan = 4;
    if (editing.mode === "replace") cell.append(...replaceControls(entry.name));
    else {
      const controls = document.createElement("div");
      controls.className = "secret-replace";
      controls.append(
        button(t("secretManager.confirmDelete"), "secret-danger", function () {
          editing = null;
          hide();
          vscode.postMessage({ type: "secret.delete", name: entry.name });
        }),
        button(t("secretManager.cancel"), "secret-secondary", function () { editing = null; render(); })
      );
      cell.append(controls);
    }
    detail.append(cell);
    return [tr, detail];
  }
  function replaceControls(name) {
    const form = document.createElement("form");
    form.className = "secret-replace";
    form.autocomplete = "off";
    const value = document.createElement("input");
    value.type = "password";
    value.spellcheck = false;
    value.placeholder = t("secretManager.newValue");
    value.setAttribute("aria-label", t("secretManager.newValue"));
    const save = document.createElement("button");
    save.type = "submit";
    save.textContent = t("secretManager.save");
    form.append(value, save, button(t("secretManager.cancel"), "secret-secondary", function () { editing = null; hide(); render(); }));
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!value.value) { value.focus(); return; }
      save.disabled = value.disabled = true;
      try {
        await store(name, value.value);
        value.value = "";
        editing = null;
        hide();
        render();
      } catch {
        save.disabled = value.disabled = false;
        show(t("secretManager.storeFailed"), value);
      }
    });
    return [form];
  }
  function focusEditing() {
    const target = editing && rows.querySelector(`tr[data-detail-for="${editing.name}"] input, tr[data-detail-for="${editing.name}"] button`);
    target?.focus();
  }
  /** Adding a key that already exists replaces its value; the button says so. */
  function updateAddLabel() {
    const exists = entries.some(entry => entry.name === addName.value.trim());
    addSubmit.textContent = t(exists ? "secretManager.replace" : "secretManager.add");
  }

  /**
   * The key field keeps only what a key may contain (letters, digits and underscores, not starting with a digit), so no
   * format notice is needed (Human 2026-11-11, message d814f9ca: the notice was removed).
   */
  function cleanName() {
    const before = addName.value, caret = addName.selectionStart ?? before.length;
    const clean = text => text.replace(/[^A-Za-z0-9_]/g, "");
    const cleaned = clean(before).replace(/^[0-9]+/, "");
    if (cleaned !== before) {
      const kept = Math.max(0, Math.min(cleaned.length, clean(before.slice(0, caret)).length - (clean(before).length - cleaned.length)));
      addName.value = cleaned;
      addName.setSelectionRange(kept, kept);
    }
    updateAddLabel();
  }
  addName.addEventListener("input", function (event) { if (!event.isComposing) cleanName(); });
  addName.addEventListener("compositionend", cleanName);
  addForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    const name = addName.value.trim();
    if (!keyPattern.test(name)) { addName.focus(); return; }
    if (!addValue.value) { addValue.focus(); return; }
    hide();
    addSubmit.disabled = true;
    try {
      await store(name, addValue.value);
      addName.value = "";
      addValue.value = "";
      updateAddLabel();
      addName.focus();
    } catch {
      show(t("secretManager.storeFailed"), addValue);
    } finally {
      addSubmit.disabled = false;
    }
  });

  // Tabs: prompt shortcuts ("/") and secure keys ("$"). The tab last viewed is kept in the webview state, so the
  // settings tile and the command palette reopen it; a chat's "/" or "$" menu asks for its own tab (variables.section).
  const tabs = [...document.querySelectorAll("#variables-tabs [role=\"tab\"]")];
  function select(section, focus) {
    const tab = tabs.find(item => item.dataset.section === section);
    if (!tab) return;
    for (const item of tabs) {
      const selected = item === tab;
      item.setAttribute("aria-selected", String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.getElementById(item.getAttribute("aria-controls")).hidden = !selected;
    }
    vscode.setState({ ...(vscode.getState() || {}), section });
    if (focus) tab.focus();
  }
  for (const tab of tabs) {
    tab.addEventListener("click", function () { select(tab.dataset.section, false); });
    tab.addEventListener("keydown", function (event) {
      const index = tabs.indexOf(tab);
      const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(tabs[(next + tabs.length) % tabs.length].dataset.section, true);
    });
  }
  select(vscode.getState()?.section === "secrets" ? "secrets" : "shortcuts", false);

  const shortcutTab = shortcutsTab({ vscode, t, time, button, iconButton });
  render();
  vscode.postMessage({ type: "promptShortcuts.list" });
  vscode.postMessage({ type: "secret.list" });

  /**
   * The prompt shortcut tab: the same user-wide store, rules and error texts as the chat's "/" editor. Adding and editing
   * happen in one editor above the table; deleting asks once more, as for keys.
   */
  function shortcutsTab(ui) {
    const rowsBody = document.getElementById("shortcut-rows");
    const emptyText = document.getElementById("shortcut-empty");
    const countBadge = document.getElementById("shortcut-count");
    const descriptionHead = document.querySelector(".shortcut-description-head");
    const listFeedback = document.getElementById("shortcut-feedback");
    const editor = document.getElementById("shortcut-editor");
    const editorTitle = document.getElementById("shortcut-editor-title");
    const nameInput = document.getElementById("shortcut-name");
    const bodyInput = document.getElementById("shortcut-body");
    const editorError = document.getElementById("shortcut-error");
    const saveButton = document.getElementById("shortcut-save");
    const cancelButton = document.getElementById("shortcut-cancel");
    const addButton = document.getElementById("shortcut-add");
    let shortcuts = [];
    /** The shortcut in the editor: { id, revision, description? }; revision 0 adds a new one. */
    let draft = null;
    /** The row asking to confirm its deletion. */
    let deleting = null;
    /** The one request waiting for its result: { action, id }. */
    let pending = null;

    function feedback(element, text) {
      element.textContent = text || "";
      element.hidden = !text;
    }
    function busy() {
      const waiting = Boolean(pending);
      for (const control of [nameInput, bodyInput, saveButton, cancelButton]) control.disabled = waiting;
    }
    function openEditor(item) {
      draft = item ? { id: item.id, revision: item.revision, ...(item.description !== undefined ? { description: item.description } : {}) }
        : { id: crypto.randomUUID().replace(/-/g, ""), revision: 0 };
      deleting = null;
      editorTitle.textContent = ui.t(item ? "shortcuts.prompt.editTitle" : "shortcuts.prompt.addTitle");
      editor.setAttribute("aria-label", editorTitle.textContent);
      nameInput.value = item ? item.name : "";
      bodyInput.value = item ? item.body : "";
      feedback(editorError, "");
      feedback(listFeedback, "");
      editor.hidden = false;
      busy();
      render();
      nameInput.focus();
    }
    function closeEditor() {
      draft = null;
      editor.hidden = true;
      feedback(editorError, "");
      render();
    }
    function preview(body) {
      return body.split("\n").find(line => line.trim()) || "";
    }
    function render() {
      countBadge.textContent = shortcuts.length ? String(shortcuts.length) : "";
      emptyText.hidden = shortcuts.length > 0;
      // The description column shows only when a shortcut has one.
      const described = shortcuts.some(item => item.description && item.description.trim());
      descriptionHead.hidden = !described;
      rowsBody.replaceChildren(...shortcuts.flatMap(item => row(item, described)));
    }
    function row(item, described) {
      const tr = document.createElement("tr");
      tr.dataset.id = item.id;
      const cell = (text, className) => { const td = document.createElement("td"); td.className = className; td.textContent = text; return td; };
      const name = cell("/" + item.name, "secret-name shortcut-name");
      const body = cell(preview(item.body), "shortcut-preview");
      body.title = item.body.length > 400 ? item.body.slice(0, 400) + "…" : item.body;
      const updated = cell(ui.time(Date.parse(item.updatedAt)), "secret-time");
      const actions = document.createElement("td");
      actions.className = "secret-actions";
      actions.append(
        ui.iconButton("edit", ui.t("shortcuts.prompt.editNamed", item.name), function () { openEditor(item); }),
        ui.iconButton("delete", ui.t("shortcuts.prompt.delete"), function () {
          deleting = deleting === item.id ? null : item.id;
          feedback(listFeedback, "");
          render();
          rowsBody.querySelector(`tr[data-detail-for="${CSS.escape(item.id)}"] button`)?.focus();
        }));
      tr.append(name, ...(described ? [cell(item.description || "", "shortcut-description")] : []), body, updated, actions);
      if (draft?.id === item.id) tr.classList.add("secret-editing-source");
      if (deleting !== item.id) return [tr];
      tr.classList.add("secret-editing", "secret-deleting");
      const detail = document.createElement("tr");
      detail.className = "secret-detail";
      detail.dataset.detailFor = item.id;
      const td = document.createElement("td");
      td.colSpan = described ? 5 : 4;
      const controls = document.createElement("div");
      controls.className = "secret-replace";
      const confirm = ui.button(ui.t("shortcuts.prompt.deleteConfirm"), "secret-danger", function () {
        if (pending) return;
        pending = { action: "delete", id: item.id };
        confirm.disabled = true;
        ui.vscode.postMessage({ type: "promptShortcuts.delete", id: item.id, revision: item.revision });
      });
      controls.append(confirm, ui.button(ui.t("shortcuts.prompt.cancel"), "secret-secondary", function () { deleting = null; render(); }));
      td.append(controls);
      detail.append(td);
      return [tr, detail];
    }
    function receive(message) {
      shortcuts = Array.isArray(message.shortcuts) ? message.shortcuts : shortcuts;
      if (deleting && !shortcuts.some(item => item.id === deleting)) deleting = null;
      const mine = pending && message.action === pending.action && message.id === pending.id;
      if (mine) {
        const done = pending;
        pending = null;
        busy();
        if (message.error) {
          // The host's text, exactly as the chat's "/" editor shows it.
          if (done.action === "save" && draft?.id === done.id) { feedback(editorError, message.error); render(); nameInput.focus(); return; }
          deleting = null;
          feedback(listFeedback, message.error);
        } else if (done.action === "save" && draft?.id === done.id) {
          closeEditor();
          addButton.focus();
          return;
        }
      }
      render();
    }

    addButton.addEventListener("click", function () { openEditor(null); });
    // An explained error goes away once the Human edits the text it was about.
    for (const input of [nameInput, bodyInput]) input.addEventListener("input", function () { if (!pending) feedback(editorError, ""); });
    cancelButton.addEventListener("click", function () { closeEditor(); addButton.focus(); });
    editor.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !event.isComposing && !pending) { event.preventDefault(); closeEditor(); addButton.focus(); }
    });
    editor.addEventListener("submit", function (event) {
      event.preventDefault();
      if (pending || !draft) return;
      // Empty values are explained; nothing else about the text is checked or changed (same as the chat editor).
      if (!nameInput.value.trim()) { feedback(editorError, ui.t("shortcuts.prompt.nameRequired")); nameInput.focus(); return; }
      if (!bodyInput.value.trim()) { feedback(editorError, ui.t("shortcuts.prompt.bodyRequired")); bodyInput.focus(); return; }
      feedback(editorError, "");
      pending = { action: "save", id: draft.id };
      busy();
      ui.vscode.postMessage({ type: "promptShortcuts.save", shortcut: { id: draft.id, name: nameInput.value, ...(draft.description !== undefined ? { description: draft.description } : {}),
        body: bodyInput.value, revision: draft.revision } });
    });
    render();
    return { receive };
  }
})();
