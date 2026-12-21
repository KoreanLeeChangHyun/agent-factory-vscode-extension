globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Owner mentions (사용자님 2026-12-20, messages 480306c6 and e613610a, answer "3"): typing "@" at the start of a word lists
// the project's other owner chats by name; choosing one replaces only that "@query" with "@이름 ". A message that mentions
// exactly one owner goes to that owner (`owner.mention`, the plugin's `messages.py mention`) and shows in both chats.
// The text stays as written, and mentions show in their own colour like keywords. Files are referenced only by the
// attach button and drag-and-drop, never by "@".
globalThis.AgentFactoryChat.ownerMentions = function (host) {
  "use strict";

  const { t, vscode, prompt, menu, enabled, isComposing, onDraftChanged } = host;
  let open = false, query = "", trigger = null, active = 0, owners = [], requested = false;
  const TRIGGER = /(^|\s)@([^\s@]*)$/u;

  const known = () => enabled() ? owners : [];
  /** Longest names first, so "@디버그 센터" is not read as "@디버그". */
  const byLength = () => known().slice().sort((a, b) => b.name.length - a.name.length);
  function matches() {
    const wanted = query.toLocaleLowerCase();
    return known().filter(owner => owner.name.toLocaleLowerCase().includes(wanted) || owner.agentId.toLocaleLowerCase().includes(wanted));
  }
  /** The host's list of the other owner chats (`owners.list`). */
  function receive(list) {
    owners = Array.isArray(list) ? list.filter(item => item && typeof item.agentId === "string" && item.agentId && typeof item.name === "string" && item.name.trim())
      .map(item => ({ agentId: item.agentId, name: item.name.trim() })) : [];
    if (open) render();
    paint();
  }
  function refresh() {
    if (!enabled()) return;
    requested = true;
    vscode.postMessage({ type: "owners.list.request" });
  }
  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function close() {
    if (!open) return;
    open = false; trigger = null; active = 0;
    menu.hidden = true; menu.replaceChildren();
    prompt.removeAttribute("aria-activedescendant");
    prompt.setAttribute("aria-expanded", "false");
  }
  function detect() {
    if (!enabled() || prompt.selectionStart !== prompt.selectionEnd) return close();
    const before = prompt.value.slice(0, prompt.selectionStart);
    const found = TRIGGER.exec(before);
    if (!found) return close();
    trigger = { start: before.length - found[2].length - 1, end: prompt.selectionStart };
    if (query !== found[2]) active = 0;
    // Each new "@" reads the list again: an owner chat opened or renamed meanwhile appears.
    if (!open || !requested) refresh();
    query = found[2]; open = true;
    render();
  }
  function insert(owner) {
    const span = trigger;
    if (!span || prompt.value.slice(span.start, span.end) !== "@" + query) { close(); return; }
    prompt.focus();
    prompt.setSelectionRange(span.start, span.end);
    const text = "@" + owner.name + " ";
    if (!document.execCommand("insertText", false, text)) {
      prompt.setRangeText(text, span.start, span.end, "end");
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
    }
    close();
    onDraftChanged();
  }
  function render() {
    const list = matches();
    menu.replaceChildren();
    menu.hidden = false;
    prompt.setAttribute("aria-expanded", "true");
    const heading = el("div", undefined, "prompt-shortcut-heading");
    heading.append(el("strong", t("ownerMentions.title")));
    const listbox = el("ul", undefined, "prompt-shortcut-list");
    listbox.id = "owner-mention-list";
    listbox.setAttribute("role", "listbox");
    listbox.setAttribute("aria-label", t("ownerMentions.title"));
    prompt.setAttribute("aria-controls", listbox.id);
    if (!list.length) listbox.append(el("li", known().length ? t("ownerMentions.noMatch", query) : t("ownerMentions.none"), "prompt-shortcut-empty"));
    active = Math.min(active, Math.max(0, list.length - 1));
    list.forEach((owner, index) => {
      const row = el("li", undefined, "prompt-shortcut-option session-mention-option");
      row.id = "owner-mention-" + owner.agentId;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === active));
      const choose = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", "@" + owner.name));
      choose.append(title, el("span", owner.agentId, "prompt-shortcut-preview"));
      row.append(choose);
      row.addEventListener("mousedown", event => event.preventDefault());
      row.addEventListener("click", () => insert(owner));
      listbox.append(row);
    });
    menu.append(heading, listbox);
    const selected = list[active];
    if (selected) prompt.setAttribute("aria-activedescendant", "owner-mention-" + selected.agentId);
    else prompt.removeAttribute("aria-activedescendant");
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }
  function keydown(event) {
    if (!open || isComposing(event)) return false;
    const list = matches();
    if (event.key === "Escape") { close(); return true; }
    if (!list.length) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { active = (active + (event.key === "ArrowDown" ? 1 : list.length - 1)) % list.length; render(); return true; }
    if ((event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || (event.key === "Tab" && !event.shiftKey)) { insert(list[active]); return true; }
    return false;
  }
  /** Each "@이름" of a known owner in the text: its start, end and owner, in the order written. */
  function tokens(text) {
    const value = String(text || ""), found = [], names = byLength();
    for (let index = value.indexOf("@"); index >= 0; index = value.indexOf("@", index + 1)) {
      if (index > 0 && !/\s/u.test(value[index - 1])) continue;
      const owner = names.find(item => value.startsWith(item.name, index + 1) && (index + 1 + item.name.length === value.length || /[\s.,!?:;)]/u.test(value[index + 1 + item.name.length])));
      if (owner) found.push({ start: index, end: index + 1 + owner.name.length, owner });
    }
    return found;
  }
  /** The owners the text mentions, each once, in the order written. */
  function targets(text) {
    const found = new Map();
    for (const token of tokens(text)) if (!found.has(token.owner.agentId)) found.set(token.owner.agentId, token.owner);
    return [...found.values()];
  }
  /** Appends the text to the node with each mention of a known owner in its own span. */
  function appendHighlighted(node, text) {
    let last = 0;
    for (const token of tokens(text)) {
      if (token.start > last) node.append(document.createTextNode(text.slice(last, token.start)));
      node.append(el("span", text.slice(token.start, token.end), "session-mention"));
      last = token.end;
    }
    if (last < text.length) node.append(document.createTextNode(text.slice(last)));
  }
  /** Colours the mentions in a sent message's own text (its first text node), as keywords. */
  function highlight(content) {
    const node = content?.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE || !tokens(node.textContent).length) return;
    const fragment = document.createDocumentFragment();
    appendHighlighted(fragment, node.textContent);
    node.replaceWith(fragment);
  }
  // The composer shows its mentions in colour too: a mirror under the transparent textarea text draws the same text.
  const mirror = el("div", undefined, "prompt-mention-mirror");
  mirror.setAttribute("aria-hidden", "true");
  prompt.before(mirror);
  const COPIED = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "tabSize"];
  function paint() {
    const text = prompt.value, shown = tokens(text).length > 0;
    prompt.classList.toggle("has-mentions", shown);
    mirror.hidden = !shown;
    if (!shown) { mirror.replaceChildren(); return; }
    const style = getComputedStyle(prompt);
    for (const key of COPIED) mirror.style[key] = style[key];
    mirror.style.top = prompt.offsetTop + "px"; mirror.style.left = prompt.offsetLeft + "px";
    mirror.style.width = prompt.clientWidth + "px"; mirror.style.height = prompt.clientHeight + "px";
    mirror.replaceChildren();
    appendHighlighted(mirror, text + "\n");
    mirror.scrollTop = prompt.scrollTop;
  }
  document.addEventListener("pointerdown", event => { if (open && event.target !== prompt && !menu.contains(event.target)) close(); });
  prompt.addEventListener("keydown", function (event) {
    if (keydown(event)) { event.preventDefault(); event.stopImmediatePropagation(); event.stopPropagation(); }
  }, true);
  prompt.addEventListener("input", function (event) { paint(); if (!event.isComposing) detect(); });
  prompt.addEventListener("scroll", () => { mirror.scrollTop = prompt.scrollTop; });
  // The mirror sits at the textarea's offset in the composer, which moves when attachments appear above it (Human 2026-11-18,
  // message 2e8335f1). The composer grows or shrinks with them.
  const follow = new ResizeObserver(() => { if (!mirror.hidden) paint(); });
  follow.observe(prompt);
  const box = prompt.closest(".composer") || prompt.offsetParent;
  if (box && box !== prompt) follow.observe(box);
  // Sending, input history and restores set the draft without an input event; the mirror follows those too.
  const valueProperty = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
  let paintQueued = false;
  Object.defineProperty(prompt, "value", { configurable: true, enumerable: true, get() { return valueProperty.get.call(this); },
    set(value) { valueProperty.set.call(this, value); if (!paintQueued) { paintQueued = true; queueMicrotask(() => { paintQueued = false; paint(); }); } } });
  prompt.addEventListener("compositionend", function () { setTimeout(detect, 0); });
  prompt.addEventListener("click", detect);
  prompt.addEventListener("blur", function () { setTimeout(function () { if (!menu.contains(document.activeElement)) close(); }, 0); });
  return { close, receive, refresh, targets, highlight, paint, get open() { return open; } };
};
