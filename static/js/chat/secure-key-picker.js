globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Attaching registered secure keys from the composer (Human 2026-11-10, message 9e273238 approving both ways): the key
// button next to the secure-input lock lists the registered keys, and typing "$" at the start of a word lists the keys
// that match. Choosing one adds its lock chip, as dragging it from the secure key window does. Only key names reach the
// chat; values stay in the extension host.
globalThis.AgentFactoryChat.secureKeyPicker = function (host) {
  "use strict";

  const { t, vscode, prompt, menu, button, enabled, attached, attach, isComposing, onDraftChanged } = host;
  const TRIGGER = /(^|\s)\$([A-Za-z0-9_]*)$/;
  let keys = [], loaded = false, open = false, mode = "", query = "", trigger = null, active = 0;

  function el(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
  /** Keys not yet attached; for "$" those containing the query, prefix matches first. */
  function matches() {
    const wanted = mode === "trigger" ? query.toLowerCase() : "", taken = new Set(attached());
    const prefix = name => Number(!name.toLowerCase().startsWith(wanted));
    return keys.filter(name => !taken.has(name) && name.toLowerCase().includes(wanted))
      .sort((a, b) => prefix(a) - prefix(b) || a.localeCompare(b));
  }
  function refresh() { vscode.postMessage({ type: "secret.list" }); }
  function close() {
    mode = ""; trigger = null; active = 0;
    hide();
  }
  /** Hides the list; a "$" word without a match keeps its place so typing on does not ask the host again. */
  function hide() {
    if (!open) return;
    open = false;
    menu.hidden = true; menu.replaceChildren();
    button.setAttribute("aria-expanded", "false");
    prompt.removeAttribute("aria-activedescendant");
    prompt.setAttribute("aria-expanded", "false");
  }
  function show(nextMode) {
    if (!open && nextMode === "button") refresh();
    open = true; mode = nextMode;
    button.setAttribute("aria-expanded", String(mode === "button"));
    render();
  }
  /** A "$query" ending at the caret opens the list only when a registered key matches, so "$HOME" stays plain text. */
  function detect() {
    if (mode === "button") return close();
    if (!enabled() || prompt.selectionStart !== prompt.selectionEnd) return close();
    const before = prompt.value.slice(0, prompt.selectionStart);
    const found = TRIGGER.exec(before);
    if (!found) return close();
    const start = before.length - found[2].length - 1;
    // Each new "$" asks for the current keys, so a key registered since the last list can match.
    if (!trigger || trigger.start !== start) refresh();
    trigger = { start, end: prompt.selectionStart };
    if (!loaded) return;
    if (query !== found[2]) active = 0;
    query = found[2];
    mode = "trigger";
    if (!matches().length) return hide();
    show("trigger");
  }
  function toggle() {
    if (open && mode === "button") { close(); return; }
    close();
    show("button");
    prompt.focus({ preventScroll: true });
  }
  function choose(name) {
    const span = trigger;
    if (mode === "trigger" && span && prompt.value.slice(span.start, span.end) === "$" + query) {
      prompt.focus();
      prompt.setSelectionRange(span.start, span.end);
      // execCommand keeps native undo; setRangeText is the fallback.
      if (!document.execCommand("delete")) {
        prompt.setRangeText("", span.start, span.end, "end");
        prompt.dispatchEvent(new Event("input", { bubbles: true }));
      }
      onDraftChanged();
    }
    close();
    attach(name);
    prompt.focus({ preventScroll: true });
  }
  function render() {
    const list = matches();
    menu.replaceChildren();
    menu.hidden = false;
    prompt.setAttribute("aria-expanded", "true");
    const heading = el("div", undefined, "prompt-shortcut-heading");
    const manage = el("button", t("secureKeys.manage"));
    manage.type = "button";
    manage.addEventListener("mousedown", event => event.preventDefault());
    manage.addEventListener("click", () => { close(); vscode.postMessage({ type: "control.view.open", view: "secrets" }); });
    heading.append(el("strong", t("secureInput.keys")), manage);
    const listbox = el("ul", undefined, "prompt-shortcut-list");
    listbox.id = "secure-key-list";
    listbox.setAttribute("role", "listbox");
    listbox.setAttribute("aria-label", t("secureInput.keys"));
    prompt.setAttribute("aria-controls", listbox.id);
    if (!list.length) listbox.append(el("li", t(!loaded ? "secureKeys.loading" : keys.length ? "secureKeys.allAttached" : "secureKeys.empty"), "prompt-shortcut-empty"));
    active = Math.min(active, Math.max(0, list.length - 1));
    list.forEach((name, index) => {
      const row = el("li", undefined, "prompt-shortcut-option secure-key-option");
      row.id = "secure-key-option-" + name;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === active));
      const pick = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", name));
      pick.append(title);
      row.append(pick);
      row.addEventListener("mousedown", event => event.preventDefault());
      row.addEventListener("click", () => choose(name));
      listbox.append(row);
    });
    menu.append(heading, listbox);
    if (list[active]) prompt.setAttribute("aria-activedescendant", "secure-key-option-" + list[active]);
    else prompt.removeAttribute("aria-activedescendant");
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }
  function keydown(event) {
    if (!open || isComposing(event)) return false;
    if (event.key === "Escape") { close(); return true; }
    const list = matches();
    if (!list.length) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { active = (active + (event.key === "ArrowDown" ? 1 : list.length - 1)) % list.length; render(); return true; }
    if ((event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || (event.key === "Tab" && !event.shiftKey)) { choose(list[active]); return true; }
    return false;
  }
  /** The host's registered key names; values never come to the chat. */
  function receive(message) {
    keys = [...new Set((Array.isArray(message.entries) ? message.entries : [])
      .map(entry => entry?.name).filter(name => typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)))];
    loaded = true;
    if (open && mode === "button") render();
    else if (prompt === document.activeElement) detect();
  }

  button.addEventListener("click", toggle);
  document.addEventListener("pointerdown", event => {
    if (open && event.target !== prompt && !menu.contains(event.target) && !button.contains(event.target)) close();
  });
  prompt.addEventListener("keydown", function (event) {
    if (keydown(event)) { event.preventDefault(); event.stopImmediatePropagation(); event.stopPropagation(); }
  }, true);
  prompt.addEventListener("input", function (event) { if (!event.isComposing) detect(); });
  prompt.addEventListener("compositionend", function () { setTimeout(detect, 0); });
  prompt.addEventListener("click", function () { if (mode !== "button") detect(); });
  prompt.addEventListener("blur", function () {
    // The key button's list stays open while the prompt takes focus; a pointer outside or Escape closes it.
    setTimeout(function () { if (mode !== "button" && document.activeElement !== prompt && !menu.contains(document.activeElement) && document.activeElement !== button) close(); }, 0);
  });
  return { close, receive, get open() { return open; } };
};
