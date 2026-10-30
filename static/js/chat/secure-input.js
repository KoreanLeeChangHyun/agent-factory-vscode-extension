globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.secureInput = function (host) {
  "use strict";

  const {
    t, vscode, prompt, inputFeedback, sealForHost, finish, close, changed, state, referencesChanged
  } = host;

  const fields = document.getElementById("secure-input-fields");
  // A pristine row to copy for each added secure value; it keeps the template's localization markers.
  const blankRow = fields.querySelector(".secure-input-row").cloneNode(true);
  // The key is also the environment variable name a command receives.
  const keyPattern = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
  const dragType = "application/x-agent-factory-secure-key";
  const referenceList = document.getElementById("secure-key-attachments");
  let renderedReferences;
  state.secureKeyReferences = [...new Set((Array.isArray(state.secureKeyReferences) ? state.secureKeyReferences : [])
    .filter(name => typeof name === "string" && keyPattern.test(name)))];

  function hasReferenceData(dataTransfer) {
    return state.role === "main" && Array.from(dataTransfer?.types || []).includes(dragType);
  }
  function addDroppedReference(dataTransfer) {
    if (!hasReferenceData(dataTransfer)) return false;
    try {
      const { name } = JSON.parse(dataTransfer.getData(dragType));
      if (typeof name !== "string" || !keyPattern.test(name)) return true;
      if (!state.secureKeyReferences.includes(name)) state.secureKeyReferences.push(name);
      renderReferences();
      referencesChanged();
      prompt.focus({ preventScroll: true });
    } catch { /* Invalid drag data is consumed without becoming message text. */ }
    return true;
  }
  function renderReferences() {
    const signature = JSON.stringify([state.role, state.secureKeyReferences, t("attachment.remove", "")]);
    if (signature === renderedReferences) return;
    renderedReferences = signature;
    referenceList.hidden = state.role !== "main" || !state.secureKeyReferences.length;
    referenceList.replaceChildren(...state.secureKeyReferences.map(function (name) {
      const chip = document.createElement("div");
      chip.className = "attachment-chip secure-key-attachment";
      const label = document.createElement("span");
      label.className = "attachment-chip-name";
      label.textContent = name;
      chip.title = name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "attachment-remove";
      remove.textContent = "×";
      remove.setAttribute("aria-label", t("attachment.remove", name));
      remove.addEventListener("click", function () {
        const index = state.secureKeyReferences.indexOf(name);
        state.secureKeyReferences.splice(index, 1);
        renderReferences();
        referencesChanged();
        (referenceList.querySelectorAll("button")[Math.min(index, state.secureKeyReferences.length - 1)] || prompt).focus();
      });
      chip.append(lockIcon(), label, remove);
      return chip;
    }));
  }
  function withReferences(text) {
    const found = referencePattern.exec(text);
    const names = [...new Set([...(found ? found[1].split(", ") : []), ...state.secureKeyReferences])];
    const body = found ? text.slice(0, found.index) : text;
    return names.length ? (body ? body + "\n\n" : "") + t("secureInput.reference", names.join(", ")) : text;
  }
  // The host runs one command with at most 16 values.
  const maxRows = 16;
  const waiting = new Map();
  let registering = false;

  fields.addEventListener("click", function (event) {
    const button = event.target.closest?.(".secure-input-remove");
    if (button && fields.contains(button)) removeRow(button.closest(".secure-input-row"));
  });

  function rows() {
    return Array.from(fields.querySelectorAll(".secure-input-row"));
  }
  function inputs(row) {
    return { key: row.querySelector(".secure-input-key"), value: row.querySelector(".secure-input-value") };
  }
  function addRow() {
    const all = rows();
    if (all.length >= maxRows) return;
    const row = blankRow.cloneNode(true);
    for (const attribute of ["title", "aria-label", "placeholder"]) {
      for (const element of row.querySelectorAll("[data-i18n-" + attribute + "]")) element.setAttribute(attribute, t(element.getAttribute("data-i18n-" + attribute)));
    }
    all.at(-1).after(row);
    inputs(row).key.focus({ preventScroll: true });
  }
  /** Removing the only row closes secure input. */
  function removeRow(row) {
    const all = rows();
    if (all.length <= 1) {
      clear();
      inputFeedback.hidden = true;
      close();
      return;
    }
    const index = all.indexOf(row);
    const next = all[index + 1] || all[index - 1];
    row.remove();
    inputs(next).key.focus({ preventScroll: true });
    changed();
  }
  /** Rows with a key or a value; fully empty rows are ignored. */
  function entries() {
    return rows().map(function (row) {
      const { key, value } = inputs(row);
      return { key, value, name: key.value.trim() };
    }).filter(function (entry) { return entry.name || entry.value.value; });
  }

  function expect(id, type) {
    return new Promise(function (resolve, reject) {
      const timer = setTimeout(function () { waiting.delete(id); reject(new Error("timeout")); }, 30_000);
      waiting.set(id, { type, resolve: function (message) { clearTimeout(timer); resolve(message); } });
    });
  }
  function receive(message) {
    const waiter = waiting.get(message.id);
    if (!waiter || waiter.type !== message.type) return;
    waiting.delete(message.id);
    waiter.resolve(message);
  }
  function feedback(text, target) {
    inputFeedback.textContent = text;
    inputFeedback.hidden = false;
    target?.focus();
  }
  async function store(name, value) {
    const id = crypto.randomUUID();
    const challenge = expect(id, "secret.challenge");
    vscode.postMessage({ type: "secret.prepare", id });
    const sealed = await sealForHost((await challenge).publicKey, value);
    const stored = expect(id, "secret.stored");
    vscode.postMessage({ type: "secret.store", id, name, key: sealed.key, iv: sealed.iv, data: sealed.data });
    if ((await stored).failed) throw new Error("failed");
  }

  /** Stores every value through the host, then sends the message carrying the key names only. */
  function register(send) {
    if (registering) return true;
    const filled = entries();
    if (!filled.length) { feedback(t("secureInput.invalidKey"), inputs(rows()[0]).key); return false; }
    const names = new Set();
    for (const entry of filled) {
      if (!keyPattern.test(entry.name)) { feedback(t("secureInput.invalidKey"), entry.key); return false; }
      if (names.has(entry.name)) { feedback(t("secureInput.duplicateKey", entry.name), entry.key); return false; }
      names.add(entry.name);
      if (!entry.value.value) { feedback(t("secureInput.missingValue"), entry.value); return false; }
    }
    inputFeedback.hidden = true;
    registering = true;
    void (async function () {
      let current = filled[0];
      try {
        for (const entry of filled) {
          current = entry;
          await store(entry.name, entry.value.value);
        }
        clear();
        const text = prompt.value.trim();
        prompt.value = (text ? text + "\n\n" : "") + t("secureInput.reference", [...names].join(", "));
        finish();
        send();
      } catch {
        feedback(t("secureInput.storeFailed"), current.value);
      } finally {
        registering = false;
      }
    })();
    return true;
  }
  // The reference line a message carries, in either UI language, so its chips survive a language change.
  const referencePattern = /(?:^|\n\n)\[(?:Secure value key|보안 값 키): ([A-Za-z_][A-Za-z0-9_]*(?:, [A-Za-z_][A-Za-z0-9_]*)*)\]$/;
  /** Shows a message's secure keys as lock chips instead of the bracketed reference line. */
  function renderUserText(content, text) {
    const found = referencePattern.exec(text);
    content.textContent = found ? text.slice(0, found.index) : text;
    if (!found) return;
    const trail = document.createElement("div");
    trail.className = "secure-key-trail";
    trail.setAttribute("aria-label", t("secureInput.keys"));
    for (const name of found[1].split(", ")) {
      const chip = document.createElement("span");
      chip.className = "secure-key-chip";
      chip.title = t("secureInput.keyChip");
      chip.append(lockIcon(), document.createTextNode(name));
      trail.append(chip);
    }
    content.append(trail);
  }
  function lockIcon() {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    const body = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    for (const [name, value] of [["x", "5"], ["y", "10"], ["width", "14"], ["height", "11"], ["rx", "2"]]) body.setAttribute(name, value);
    const shackle = document.createElementNS("http://www.w3.org/2000/svg", "path");
    shackle.setAttribute("d", "M8 10V6a4 4 0 0 1 8 0v4");
    icon.append(body, shackle);
    return icon;
  }
  function clear() {
    rows().slice(1).forEach(function (row) { row.remove(); });
    const { key, value } = inputs(rows()[0]);
    key.value = "";
    value.value = "";
  }
  function hasContent() {
    return entries().length > 0;
  }
  function focus() {
    const empty = rows().map(inputs).flatMap(function (pair) { return [pair.key, pair.value]; }).find(function (input) { return !input.value; });
    (empty || inputs(rows()[0]).key).focus({ preventScroll: true });
  }

  return {
    register, receive, clear, focus, hasContent, addRow, renderUserText,
    hasReferenceData, addDroppedReference, renderReferences, withReferences
  };
};
