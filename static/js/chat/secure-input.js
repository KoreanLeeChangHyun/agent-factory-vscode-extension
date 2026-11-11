globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.secureInput = function (host) {
  "use strict";

  // Values are registered in the secure key window (the lock button opens it); the composer attaches key names only.
  const { t, prompt, state, referencesChanged } = host;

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
      addReference(JSON.parse(dataTransfer.getData(dragType)).name);
      prompt.focus({ preventScroll: true });
    } catch { /* Invalid drag data is consumed without becoming message text. */ }
    return true;
  }
  /** Attaches a registered key as a lock chip; the message carries its name only. */
  function addReference(name) {
    if (state.role !== "main" || typeof name !== "string" || !keyPattern.test(name)) return;
    if (!state.secureKeyReferences.includes(name)) state.secureKeyReferences.push(name);
    renderReferences();
    referencesChanged();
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
  return {
    renderUserText, hasReferenceData, addDroppedReference, addReference, renderReferences, withReferences
  };
};
